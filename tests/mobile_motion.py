"""Run after npm run build with Python Playwright and its WebKit and Chromium browsers."""

import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

base = os.getenv("ROOT", "/")


def serve(route):
    url = urlparse(route.request.url)
    if url.hostname != "test.local" or not url.path.startswith(base):
        return route.abort()
    path = Path("dist", url.path[len(base):])
    if path.is_dir():
        path = path / "index.html"
    return route.fulfill(path=str(path))


def check(browser, width, reduce=False):
    page = browser.new_page(
        viewport={"width": width, "height": 844},
        is_mobile=True, has_touch=True, device_scale_factor=2,
        reduced_motion="reduce" if reduce else "no-preference",
    )
    page.set_default_timeout(4000)
    page.route("**/*", serve)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("https://test.local" + base)
    page.evaluate("""() => {
        const menu = document.querySelector('#mobile-menu');
        const panel = menu.querySelector('.mobile-menu-panel');
        const photo = document.querySelector('.story img');
        window.framesSeen = [];
        window.opacitySeen = [];
        function tick() {
            if (menu.open) framesSeen.push([panel.getBoundingClientRect().x, menu.scrollLeft, scrollX, scrollY]);
            opacitySeen.push(Number(getComputedStyle(photo).opacity));
            requestAnimationFrame(tick);
        }
        tick();
    }""")
    page.wait_for_timeout(150)
    page.evaluate("window.scrollTo({top:500,behavior:'instant'})")
    page.wait_for_timeout(650)
    opacity = page.evaluate("opacitySeen")
    assert opacity[-1] == 1, opacity
    if reduce:
        assert min(opacity) == 1
    else:
        assert min(opacity) == 0 and any(0 < x < 1 for x in opacity), opacity
    for close in ("button", "backdrop"):
        page.evaluate("framesSeen.length = 0")
        page.touchscreen.tap(width - 43, 33)
        page.wait_for_timeout(420)
        frames = page.evaluate("framesSeen")
        xs = [frame[0] for frame in frames]
        left = width - min(width * 0.88, 384)
        assert xs and abs(xs[-1] - left) < 1, frames
        assert all(abs(x) < 1 and sx == 0 and sy == 500 for _, x, sx, sy in frames), frames
        assert all(b <= a + 1 for a, b in zip(xs, xs[1:])), xs
        if reduce:
            assert max(xs) - min(xs) < 1
        else:
            assert xs[0] > left + 10, xs
        page.touchscreen.tap(width - 42 if close == "button" else 8, 42)
        page.wait_for_selector("#mobile-menu", state="hidden")
        assert page.evaluate("scrollY") == 500
    assert not errors, errors
    print(browser.browser_type.name, width, "reduced" if reduce else "normal", "passed", flush=True)
    page.close()


with sync_playwright() as pw:
    for engine in (pw.webkit, pw.chromium):
        browser = engine.launch(executable_path=os.getenv(engine.name.upper() + "_PATH"))
        for width in (320, 390, 430):
            check(browser, width)
        check(browser, 390, reduce=True)
        browser.close()
