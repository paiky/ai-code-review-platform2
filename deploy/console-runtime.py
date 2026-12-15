"""Remote side of the Windows deployment console. Receives one request on SSH stdin."""
import base64
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
from urllib.parse import quote, urlsplit


def require(ok, message):
    if not ok:
        raise ValueError(message)


def output(args):
    return subprocess.check_output(list(map(str, args)), universal_newlines=True).strip()


def run(args, **kwargs):
    subprocess.run(list(map(str, args)), check=True, **kwargs)


def directory(value):
    require(isinstance(value, str) and value.startswith("/") and
            not any(ord(c) < 32 for c in value) and ".." not in Path(value).parts,
            "Expected an absolute Linux directory.")
    path = Path(os.path.realpath(value))
    require(path != Path("/"), "Select a dedicated deployment directory.")
    return path


def existing_parent(path):
    while not path.exists() and path != path.parent:
        path = path.parent
    return path


def disk(path):
    parent = existing_parent(path)
    stats = os.statvfs(parent)
    return {"mount": output(["findmnt", "-n", "-o", "TARGET", "-T", parent]), "device": parent.stat().st_dev,
            "free": stats.f_bavail * stats.f_frsize}


def compose(runtime):
    return ["docker", "compose", "--env-file", str(runtime / ".env"),
            "-f", str(runtime / "docker-compose.yml")]


def config(runtime):
    require(all((runtime / name).is_file() for name in (".env", "docker-compose.yml")),
            "Incomplete runtime at %s: check .env and docker-compose.yml." % runtime)
    require(os.access(runtime / ".env", os.R_OK), "Cannot read runtime/.env.")
    result = json.loads(output(compose(runtime) + ["config", "--format", "json"]))
    image = result["services"].get("backend", {}).get("image", "")
    require(image.split(":")[0] == "ai-code-review-backend", "Unrecognized Backend image in %s" % runtime)
    return result


def instances():
    ids = output(["docker", "ps", "-aq", "--filter", "label=com.docker.compose.project"]).split()
    if not ids:
        return [], set()
    # Inspect only deployment metadata. Container environments may contain credentials.
    fmt = ('{{json .Config.Image}} {{json .Config.Labels}} {{json .Mounts}}')
    projects = set()
    rows = []
    for line in output(["docker", "inspect", "--format", "[" + fmt.replace("}} {{", "}},{{") + "]"] + ids).splitlines():
        image, labels, mounts = json.loads(line)
        project = labels["com.docker.compose.project"]
        projects.add(project)
        service = labels.get("com.docker.compose.service")
        if image.startswith("ai-code-review-") and service in ("backend", "agent-worker", "agent-egress-proxy", "frontend"):
            location = labels.get("com.docker.compose.project.working_dir", "")
            if not location.startswith("/") and service in ("agent-worker", "agent-egress-proxy") and labels.get(
                    "com.docker.compose.project.config_files", "").endswith("docker-compose.windows-agent.yml"):
                continue  # Standalone Windows workers belong to a separate Compose deployment.
            wd = directory(location)
            rows.append((wd, project, service, mounts))
    return rows, projects


def check_lock(path):
    if path.exists():
        with path.open("rb") as file:
            try:
                fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ValueError("Deployment is locked: " + str(path))


def workspace_paths(cfg, rows, source):
    binds = cfg["services"]["backend"].get("volumes", [])
    result = {}
    for key, dest, name in [
            ("LOCAL_REPO_WORKSPACE_HOST_DIR", "/app/.local/review-workspaces", "review-workspaces"),
            ("AUTO_FIX_WORKSPACE_HOST_DIR", "/app/.local/auto-fix-workspaces", "auto-fix-workspaces")]:
        matches = [v for v in binds if v.get("type") == "bind" and v["target"] == dest]
        require(len(matches) == 1, "Cannot identify workspace mount: " + dest)
        path = directory(matches[0]["source"])
        for wd, project, service, mounts in rows:
            if wd != source or (service != "backend" and not (service == "agent-worker" and name == "review-workspaces")):
                continue
            target = dest if service == "backend" else "/workspaces"
            live = [v for v in mounts if v["Destination"] == target and v["Type"] == "bind"]
            require(len(live) == 1 and directory(live[0]["Source"]) == path,
                    "Configured and actual workspace mounts disagree at " + str(source))
        require(path.is_dir(), "Missing workspace: " + str(path))
        result[key] = {"path": str(path), "name": name, "bytes": int(output(["du", "-sk", path]).split()[0]) * 1024,
                       "disk": disk(path)}
    return result


def inspect_plan(req):
    root = directory(req["root"])
    if req.get("version"):
        require(re.fullmatch(r"\d{14}", req["version"]), "Invalid deployment version.")
        require(not os.path.lexists(root / req["version"]), "Remote version already exists.")
    target = root / "runtime"
    require(target.resolve() == target, "Target runtime must not be a symlink.")
    parent = existing_parent(root)
    require(parent.is_dir() and os.access(parent, os.W_OK | os.X_OK), "Directory is not writable: " + str(parent))
    engine, docker_root = output(["docker", "info", "--format", "{{.ServerVersion}} {{.DockerRootDir}}"]).split(" ", 1)
    compose_version = output(["docker", "compose", "version", "--short"])
    require(shutil.which("flock"), "Missing flock.")
    rows, all_projects = instances()
    known = sorted(set(row[0] for row in rows))
    source = None
    pending = target / ".console-migration.json"
    if target.exists():
        config(target)
        require(os.access(target, os.W_OK) and os.access(target / ".env", os.W_OK), "Target runtime is not writable.")
        source = target
    elif req.get("source"):
        source = directory(req["source"]) / "runtime"
    elif len(known) == 1:
        source = known[0]
    elif len(known) > 1:
        raise ValueError("Choose the source deployment: " + ", ".join(map(str, known)))
    if req.get("source") and source != directory(req["source"]) / "runtime" and not pending.exists():
        raise ValueError("Source selection conflicts with the existing target.")
    action = "upgrade" if source == target else "migrate" if source else "install"
    cfg = config(source) if source else None
    project = cfg["name"] if cfg else "runtime"
    if source:
        identities = {p for wd, p, _, _ in rows if wd == source}
        require(len(identities) <= 1, "Several Compose projects share the source runtime.")
        if identities:
            project = next(iter(identities))
        related = [(wd, p) for wd, p, _, _ in rows if p == project or wd == source]
        allowed = {source}
        if pending.is_file():
            allowed.add(directory(json.loads(pending.read_text())["source"]))
        require(all(wd in allowed and p == project for wd, p in related), "Compose project identity conflicts with another runtime.")
        require(project not in all_projects or related, "Compose project belongs to another application.")
        require(os.access(source, os.W_OK), "Cannot lock source runtime: " + str(source))
        for name in (".remote-deploy.lock", ".deploy-stage3.lock"):
            check_lock(source / name)
    else:
        require(project not in all_projects, "An existing Compose project already uses the name runtime.")
    if action != "upgrade" and root.exists():
        for entry in root.iterdir():
            # Uploads from this tool carry a private marker and can survive interruption.
            require((entry / ".console-upload").is_file() and entry.name.startswith(".upload-"),
                    "Unrecognized contents in target: " + str(entry))
    spaces = workspace_paths(cfg, rows, source) if cfg else {}
    if action == "migrate":
        require(root != source.parent and source.parent not in root.parents and root not in source.parents,
                "Choose independent source and target directories.")
        for work in spaces.values():
            p = Path(work["path"])
            require(p != root and p not in root.parents and root not in p.parents, "Target overlaps a source workspace.")
    target_disk = disk(root)
    required = sum(v["bytes"] for v in spaces.values()) if action == "migrate" else 0
    require(target_disk["free"] >= required, "Insufficient target disk space for workspaces.")
    # findmnt reads mountinfo even when Docker's private directory is inaccessible.
    docker_mount = output(["findmnt", "-n", "-o", "TARGET", "-T", existing_parent(Path(docker_root))])
    return dict(action=action, source=str(source or ""), project=project, root=str(root), workspaces=spaces,
                targetDisk=target_disk, dockerDir=docker_root, dockerDisk=disk(Path(docker_mount)),
                engine=engine, compose=compose_version, candidates=list(map(str, known)))


def same_plan(req, plan):
    expected = req["plan"]
    for key in ("action", "source", "root", "project"):
        require(plan[key] == expected[key], "Deployment changed during packaging; detect again.")
    require({k: v["path"] for k, v in plan["workspaces"].items()} ==
            {k: v["path"] for k, v in expected["workspaces"].items()}, "Workspace mounts changed; detect again.")


def update_env(path, values):
    text = path.read_text()
    for key, val in values.items():
        require(not any(c in val for c in "\r\n'\0"), "Invalid character in " + key)
        line = "%s='%s'" % (key, val)
        pattern = r"(?m)^(?:export\s+)?" + key + r"=.*$"
        if re.search(pattern, text):
            text = re.sub(pattern, lambda _: line, text)
        else:
            text += "\n" + line + "\n"
    path.write_text(text)
    path.chmod(0o600)


def require_install(req):
    require(req.get("fresh"), "Select fresh installation or specify the existing source directory.")
    if not req.get("builtinMysql"):
        database = req.get("database") or ""
        db = urlsplit(database)
        require(db.scheme == "mysql+pymysql" and db.hostname and db.username and db.path.strip("/")
                and not any(c in database for c in "\r\n'\0"), "Enter a valid external MySQL DATABASE_URL.")
    require(urlsplit(req["publicUrl"]).scheme in ("http", "https") and urlsplit(req["publicUrl"]).hostname
            and not any(c in req["publicUrl"] for c in "\r\n'\0"),
            "Enter a public HTTP(S) URL.")
    require(1 <= int(req["publicPort"]) <= 65535, "Invalid public port.")


def lock(stack, path, directory_lock=False):
    fd = os.open(str(path), os.O_RDONLY if directory_lock else os.O_RDWR | os.O_CREAT, 0o600)
    stack.callback(os.close, fd)
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)


def migrate(plan, source, staged, target, upload):
    marker = staged / ".console-migration.json"
    marker.write_text(json.dumps({"source": str(source)}))
    comp = compose(source)
    backend = output(comp + ["ps", "-q", "backend"])
    workers = output(comp + ["ps", "-q", "agent-worker"]).split()
    require(backend or not workers, "Worker is running without Backend; restore the source before migration.")
    resume = source / ".console-resume-agent"
    env = dict(os.environ, ENV_FILE=str(source / ".env"), COMPOSE_FILE=str(source / "docker-compose.yml"),
               MIGRATION_RESUME_FILE=str(resume))
    stage3 = ["bash", str(upload / "deploy-stage3.sh")]
    image = config(staged)["services"]["backend"]["image"]
    source_stopped = False
    try:
        if backend:
            print("Pausing Agent, cancelling reviews and stopping workspace writers", flush=True)
            run(stage3 + ["pause-for-migration"], env=env)
            source_stopped = True
        print("Copying workspaces with writers stopped", flush=True)
        for item in plan["workspaces"].values():
            dest = staged / item["name"]
            dest.mkdir()
            run(["docker", "run", "--rm", "--network", "none", "--read-only", "--entrypoint", "cp",
                 "--mount", "type=bind,src=%s,dst=/source,readonly" % item["path"],
                 "--mount", "type=bind,src=%s,dst=/target" % dest,
                 image, "-a", "/source/.", "/target/"])
        if resume.exists():
            (staged / ".resume-agent").touch()
        staged.rename(target)
    except Exception:
        if source_stopped:
            print("Copy/cutover failed; restarting original containers: " + str(source), flush=True)
            run(["docker", "start", backend] + workers)
            if resume.exists() and workers:
                run(stage3 + ["resume-after-migration", "--workers", str(len(workers))], env=env)
        raise


def apply(req, plan, root, upload):
    target = root / "runtime"
    source = Path(plan["source"])
    version_dir = root / req["version"]
    require(not version_dir.exists() and not version_dir.is_symlink(), "Version already exists.")
    with contextlib.ExitStack() as locks:
        project_lock = locks.enter_context(socket.socket(socket.AF_UNIX))
        try:
            project_lock.bind("\0ai-code-review-console." + plan["project"])
        except OSError:
            raise ValueError("Another deployment is using the Compose project: " + plan["project"])
        lock(locks, root, True)
        same_plan(req, inspect_plan(req))
        os.environ["COMPOSE_PROJECT_NAME"] = plan["project"]
        if plan["source"]:
            lock(locks, source / ".remote-deploy.lock")
        pending = target / ".console-migration.json"
        if pending.is_file():
            previous = directory(json.loads(pending.read_text())["source"])
            lock(locks, previous / ".remote-deploy.lock")
            lock(locks, previous / ".deploy-stage3.lock")
        if plan["action"] == "migrate":
            lock(locks, source / ".deploy-stage3.lock")
        staged = upload / "new-runtime"
        if plan["action"] != "upgrade":
            staged.mkdir(mode=0o700)
            if plan["action"] == "install":
                require_install(req)
                shutil.copyfile(str(upload / ".env.example"), str(staged / ".env"))
                values = {
                    "PLATFORM_BASE_URL": req["publicUrl"],
                    "PUBLIC_HTTP_PORT": str(req["publicPort"]),
                    "GITLAB_TOKEN": "",
                    "AGENT_REVIEW_CONFIG_ENCRYPTION_KEY": base64.urlsafe_b64encode(os.urandom(32)).decode(),
                    "AGENT_REVIEW_WORKER_TOKEN": secrets.token_urlsafe(32),
                }
                if req.get("builtinMysql"):
                    mysql_root_password = secrets.token_urlsafe(32)
                    mysql_password = secrets.token_urlsafe(32)
                    values.update({
                        "COMPOSE_PROFILES": "local-mysql",
                        "MYSQL_ROOT_PASSWORD": mysql_root_password,
                        "MYSQL_USERNAME": "ai_review",
                        "MYSQL_PASSWORD": mysql_password,
                        "DATABASE_URL": "mysql+pymysql://ai_review:%s@mysql:3306/ai_code_review?charset=utf8mb4"
                        % quote(mysql_password, safe=""),
                    })
                else:
                    values["DATABASE_URL"] = req["database"]
                update_env(staged / ".env", values)
            else:
                shutil.copyfile(str(source / ".env"), str(staged / ".env"))
                update_env(staged / ".env", {**{key: "./" + w["name"] for key, w in plan["workspaces"].items()},
                                              "COMPOSE_PROJECT_NAME": plan["project"]})
        runtime = target if plan["action"] == "upgrade" else staged
        print("Loading application images", flush=True)
        run(["bash", "./load-images.sh"], cwd=str(upload), env=dict(os.environ, DEPLOY_HOME=str(runtime)))
        if plan["action"] == "migrate":
            migrate(plan, source, staged, target, upload)
        if runtime == staged:
            if plan["action"] == "install":
                review = staged / "review-workspaces"
                review.mkdir()
                review.chmod(0o755)  # The read-only Worker runs with a different UID from Backend.
                (staged / "auto-fix-workspaces").mkdir()
                staged.rename(target)
            lock(locks, target / ".remote-deploy.lock")
        upload.rename(version_dir)
        print("Starting Stage 3 upgrade", flush=True)
        run(["bash", str(target / "deploy-stage3.sh"), "upgrade", "--workers", str(req["workers"])],
            cwd=str(target), env=dict(os.environ, MIGRATION_RESUME_FILE=str(target / ".resume-agent")))
        actual = instances()[0]
        mounts = workspace_paths(config(target), actual, target)
        workers = [row for row in actual if row[:3] == (target, plan["project"], "agent-worker")]
        require(len(workers) == req["workers"], "Unexpected Worker count or deployment directory.")
        for replica in range(1, req["workers"] + 1):
            run(compose(target) + ["exec", "-T", "--index", str(replica), "agent-worker",
                                   "sh", "-c", "test -r /workspaces && test -x /workspaces"])
        for attempt in range(10):
            result = subprocess.call(compose(target) + ["exec", "-T", "frontend", "wget", "-q", "-T", "3",
                                                        "-O", "/dev/null", "http://127.0.0.1/api/health"])
            if result == 0:
                break
            require(attempt < 9, "Frontend /api/health failed after Stage 3.")
            time.sleep(2)
        print("Verified Worker mounts: " + mounts["LOCAL_REPO_WORKSPACE_HOST_DIR"]["path"], flush=True)
        if pending.is_file():
            previous = directory(json.loads(pending.read_text())["source"])
            if (previous / ".console-resume-agent").exists():
                (previous / ".console-resume-agent").unlink()
        for name in (".console-migration.json", ".resume-agent"):
            if (target / name).exists():
                (target / name).unlink()


def main():
    os.umask(0o077)
    req = json.load(sys.stdin)
    plan = inspect_plan(req)
    if req["operation"] == "inspect":
        print(json.dumps(plan))
        return
    if req["operation"] == "validate-install":
        require(plan["action"] == "install", "Target changed; detect again.")
        require_install(req)
        return
    same_plan(req, plan)
    root = Path(plan["root"])
    require(re.fullmatch(r"\d{14}", req["version"]) and re.fullmatch(r"[a-f0-9-]{36}", req["uploadId"]),
            "Invalid package identifier.")
    upload = root / (".upload-%s-%s" % (req["version"], req["uploadId"]))
    if req["operation"] == "stage":
        if plan["action"] == "install":
            require_install(req)
        package = int(req["packageBytes"])
        work = sum(w["bytes"] for w in plan["workspaces"].values()) if plan["action"] == "migrate" else 0
        required = package + work
        if plan["dockerDisk"]["device"] == plan["targetDisk"]["device"]:
            required += req["imageBytes"]
        require(plan["targetDisk"]["free"] >= required and plan["dockerDisk"]["free"] >= req["imageBytes"],
                "Insufficient free space for the package, workspaces or loaded images.")
        root.mkdir(parents=True, exist_ok=True)
        upload.mkdir()
        (upload / ".console-upload").touch()
    else:
        require(req["operation"] == "apply" and upload.parent == root and not upload.is_symlink()
                and (upload / ".console-upload").is_file(), "Invalid upload directory.")
        apply(req, plan, root, upload)


try:
    main()
except subprocess.CalledProcessError as error:
    sys.exit("Deployment command failed: %s (exit %d)" % (error.cmd[0], error.returncode))
except (ValueError, OSError, KeyError) as error:
    sys.exit(str(error))
