"""Use a fresh Chromium context to exercise direct routes and expose UI controls."""

import argparse
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


SCREENS = {
    "rubric": ("organizer", "01-rubric"),
    "soat-bai": ("team", "02-soat-bai"),
    "nop-bai": ("team", "03-nop-bai"),
    "so-loai": ("organizer", "04-so-loai"),
    "giam-khao": ("judge", "05-giam-khao"),
    "ket-qua": ("organizer", "06-ket-qua"),
}


def probe(page):
    return page.locator("body").evaluate(
        r"""body => ({
            headings: [...body.querySelectorAll('h1, h2, h3')]
                .filter(e => e.getClientRects().length).map(e => e.textContent.trim()),
            controls: [...body.querySelectorAll(
                'button, a[href], input, select, textarea, [role=button], summary'
            )].filter(e => e.getClientRects().length).map(e => ({
                type: e.tagName, inputType: e.type || undefined, name: (
                    e.getAttribute('aria-label') || e.labels?.[0]?.textContent ||
                    e.textContent || e.placeholder || ''
                ).trim().replace(/\s+/g, ' '),
                disabled: e.disabled || undefined,
                href: e.getAttribute('href')?.split('?')[0] || undefined
            })),
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth
        })"""
    )


def attach_ordinary_role(page, origin, role):
    actor = {"role": role}
    if role == "team":
        actor["teamId"] = "a"
    if role == "judge":
        actor["judgeId"] = "j1"
    response = page.request.post(f"{origin}/api/actor", data=actor)
    if not response.ok:
        raise RuntimeError(f"Ordinary demo role selection returned HTTP {response.status}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("origin")
    parser.add_argument("artifacts", type=Path)
    parser.add_argument("--executable", default=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    parser.add_argument("--preset", choices=("ready", "guided", "fresh"), default=os.environ.get("HUSTLY_QA_PRESET"))
    parser.add_argument("--routes", default=",".join(SCREENS))
    args = parser.parse_args()
    origin = args.origin.rstrip("/")
    paths = args.routes.split(",")
    args.artifacts.mkdir(parents=True, exist_ok=True)
    evidence = []
    failures = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.executable)
        for viewport in (dict(width=1440, height=900), dict(width=390, height=844)):
            context = browser.new_context(viewport=viewport, locale="vi-VN")
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error).splitlines()[0]))
            entry = page.goto(origin, wait_until="domcontentloaded")
            page.wait_for_load_state("networkidle")
            evidence.append({"screen": "/", "viewport": viewport, "status": entry.status, **probe(page)})
            if args.preset:
                reset = page.request.post(f"{origin}/api/reset", data={"preset": args.preset})
                if not reset.ok:
                    raise RuntimeError(f"Demo reset returned HTTP {reset.status}")
            for route in paths:
                role, name = SCREENS[route]
                attach_ordinary_role(page, origin, role)
                response = page.goto(f"{origin}/{route}", wait_until="domcontentloaded")
                page.wait_for_load_state("networkidle")
                metrics = probe(page)
                filename = f"ready-{viewport['width']}-{name}.png"
                status = response.status if response else None
                page.screenshot(path=str(args.artifacts / filename), animations="disabled")
                evidence.append({
                    "screen": route,
                    "viewport": viewport,
                    "status": status,
                    "screenshot": filename,
                    **metrics,
                })
                if status != 200 or not metrics["headings"]:
                    failures.append(f"{viewport['width']} {route} failed to render a heading")
                if metrics["documentWidth"] > metrics["viewportWidth"] + 1:
                    failures.append(f"{viewport['width']} {route} has horizontal body overflow")
            if errors:
                failures.extend(f"Browser page error: {error}" for error in errors)
            context.close()
        version = browser.version
        browser.close()
    report = {"browser": f"Chromium {version}", "observed": evidence, "failures": failures}
    (args.artifacts / "browser-probe.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"{len(evidence)} browser checks, {len(failures)} errors or overflow findings.")
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
