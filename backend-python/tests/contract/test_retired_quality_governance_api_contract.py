import re

from fastapi.testclient import TestClient


def test_retired_operations_are_unregistered(client: TestClient) -> None:
    paths = client.get("/openapi.json").json()["paths"]
    retired = {
        "/api/review-quality/dashboard": ["GET"],
        "/api/review-quality/agent-observation": ["GET"],
        "/api/review-quality/agent-observation/export": ["POST"],
        "/api/code-quality-reviews/rule-gaps": ["GET"],
        "/api/review-quality/acceptance-gates": ["GET", "POST"],
        "/api/review-quality/acceptance-gates/{gate_id}": ["GET", "PUT"],
        "/api/evaluation-cases/{case_id}/rule-gap-attribution": ["GET", "PUT"],
        "/api/evaluation-runs": ["GET", "POST"],
        "/api/evaluation-runs/{run_id}": ["GET"],
        "/api/evaluation-runs/{run_id}/items/{item_id}": ["PUT"],
    }
    for path, methods in retired.items():
        assert path not in paths
        url = re.sub(r"{\w+}", "1", path)
        for method in methods:
            assert client.request(method, url).status_code == 404, (method, url)
