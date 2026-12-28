import re

import pytest


def test_every_file_of_the_3d_view_is_served(api):
    page = api.get("/world/")
    assert page.status_code == 200 and "text/html" in page.headers["content-type"]

    # Follow every import and url() from the page, so a renamed file is noticed.
    seen, waiting = set(), ["style.css", "main.js", "vendor/three.min.js"]
    while waiting:
        path = waiting.pop()
        if path in seen:
            continue
        seen.add(path)
        file = api.get(f"/world/{path}")
        assert file.status_code == 200, path
        if path.endswith(".js"):
            assert "javascript" in file.headers["content-type"], path
        if not path.startswith("vendor/"):
            links = re.findall(r'from "\./([^"]+)"|url\(([^)]+)\)', file.text)
            waiting += [a or b for a, b in links]
    assert {"client.js", "orchard.js", "waterworks.js", "vendor/OrbitControls.js"} <= seen


@pytest.mark.parametrize("path", ["/health", "/plots", "/docs"])
def test_the_3d_view_does_not_hide_the_api(api, path):
    assert api.get(path).status_code == 200
