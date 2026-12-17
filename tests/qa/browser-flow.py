"""Exercise the six-screen demo with browser controls and log sanitized API observations."""

import argparse
import json
import os
import re
from pathlib import Path
from time import monotonic
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

from browser_probe import probe


class DemoFlow:
    def __init__(self, page, origin, output):
        self.page = page
        self.origin = origin
        self.output = output
        self.started = monotonic()
        self.events = []
        self.width = page.viewport_size["width"]
        self.stage = "entry"

    def log(self, event, **details):
        self.events.append({
            "s": round(monotonic() - self.started, 2),
            "stage": self.stage,
            "event": event,
            **details,
        })

    def heading(self, text):
        expect(self.page.get_by_role("heading", name=text, exact=True)).to_be_visible()

    def button(self, name, index=None):
        locator = self.page.get_by_role("button", name=name, exact=isinstance(name, str))
        return locator if index is None else locator.nth(index)

    def click(self, action, endpoint, statuses=(200, 201)):
        with self.page.expect_response(
            lambda r: r.request.method == "POST" and urlparse(r.url).path == endpoint
        ) as awaited:
            action()
        response = awaited.value
        payload = response.json()
        self.log("POST", endpoint=endpoint, status=response.status, code=payload.get("error", {}).get("code"))
        assert response.status in statuses, f"{endpoint}: HTTP {response.status} {payload.get('error')}"
        return payload.get("data")

    def navigate(self, path, heading):
        link = self.page.locator(f'a[href="{path}"]').first
        if link.is_visible():
            link.click()
        else:
            labels = {
                "/rubric": "Thiết lập rubric",
                "/soat-bai": "Soát bài",
                "/nop-bai": "Nộp bài",
                "/so-loai": "Bảng sơ loại",
                "/giam-khao": "Duyệt bài",
                "/ket-qua": "Kết quả",
            }
            self.page.get_by_role("combobox", name="Các bước cuộc thi").select_option(label=labels[path])
        expect(self.page).to_have_url(f"{self.origin}{path}")
        self.heading(heading)
        self.log("navigate", path=path)

    def role(self, role):
        chooser = self.page.get_by_label("Vai demo")
        if chooser.input_value() == role:
            return
        result = self.click(lambda: chooser.select_option(role), "/api/actor")
        assert result["role"] == role

    def take(self, step):
        filename = f"flow-{self.width}-{step}.png"
        self.page.screenshot(path=str(self.output / filename), animations="disabled")
        self.log("screenshot", file=filename)

    def review(self, submissions, judge, main_submission):
        reviewbox = self.page.get_by_label("Giám khảo demo")
        if reviewbox.input_value() != judge:
            result = self.click(lambda: reviewbox.select_option(judge), "/api/actor")
            assert result["judgeId"] == judge
        queue = self.page.get_by_label("Bài cần duyệt")
        for team_id, submission_id in submissions.items():
            expect(queue).to_be_visible()
            if queue.input_value() != submission_id:
                queue.select_option(submission_id)
            expect(self.page.get_by_role("heading", name=re.compile(f"Đội {team_id.upper()} ·"))).to_be_visible()
            path = f"/api/review/{submission_id}"
            quote = self.button(re.compile(r"Đến đoạn trích trang"), index=0)
            if team_id == "a" and judge == "j1":
                reveal = self.button("Mở gợi ý AI")
                assert reveal.count() == 0 or not reveal.is_enabled(), "AI reveal available before independent review"
                if quote.count():
                    quote.click()
                    self.log("quote-navigation")
            self.page.get_by_role("textbox", name=re.compile("Nhận định")).fill(
                f"QA {judge.upper()} ghi nhận nguồn bằng chứng và hạn chế mẫu thử của đội {team_id.upper()}."
            )
            self.click(self.button(re.compile(r"Lưu nhận định")).click, f"{path}/independent")
            if team_id == "a" and judge == "j1":
                assessment = self.click(self.button("Mở gợi ý AI").click, f"{path}/reveal")
                assert assessment["mode"] == "sample"
            score = {"a": "4", "b": "2", "c": "3", "d": "5"}[team_id]
            selectors = self.page.get_by_role("combobox", name=re.compile("^Điểm "))
            expect(selectors).to_have_count(6)
            for select in selectors.all():
                select.select_option(score)
            self.page.get_by_label("Giải trình điểm").fill(f"QA {judge.upper()} xác nhận điểm {score}/5 cho đội.")
            review = self.click(self.button("Lưu điểm cuối").click, f"{path}/final")
            assert all(str(value) == score for value in review["scores"].values())
            if team_id == "a" and judge == "j1":
                assert submission_id == main_submission
                self.take("05-giam-khao")

    def run(self):
        page = self.page
        page.goto(self.origin, wait_until="networkidle")
        self.heading("Soát bài trước khi nộp")
        page.keyboard.press("Tab")
        focus_name = page.evaluate("document.activeElement.textContent.trim().slice(0, 60)")
        assert focus_name, "Tab from entry should focus a named control."
        self.log("keyboard-focus", name=focus_name)
        self.click(self.button("Đi hết luồng từ đầu").click, "/api/reset")

        self.stage = "rubric"
        self.navigate("/rubric", "Thiết lập rubric")
        self.role("organizer")
        initial = self.click(self.button("Dùng rubric mẫu").click, "/api/rubric/extract")
        assert initial["mode"] == "sample"
        weights = page.get_by_label("Trọng số %")
        original = [weights.nth(index).input_value() for index in (0, 1)]
        weights.nth(0).fill(str(int(original[0]) + 1))
        weights.nth(1).fill(str(int(original[1]) - 1))
        changed = self.click(self.button("Công bố rubric").click, "/api/rubric/publish")
        assert [str(item["weight"]) for item in changed["criteria"][:2]] != original
        self.take("01-rubric")
        # The offline path uses the exact published fixture rubric.
        self.click(self.button("Dùng rubric mẫu").click, "/api/rubric/extract")
        restored = self.click(self.button("Công bố rubric").click, "/api/rubric/publish")
        assert [str(item["weight"]) for item in restored["criteria"][:2]] == original

        self.stage = "soat-bai"
        self.navigate("/soat-bai", "Soát bài trước khi nộp")
        self.role("team")
        self.button(re.compile(r"Bản đầu · thiếu số đo")).click()
        first = self.click(self.button("Chạy soát bài mẫu").click, "/api/drafts")
        self.button(re.compile(r"Bản sửa · bổ sung bảng đo")).click()
        second = self.click(self.button("Chạy soát bài mẫu").click, "/api/drafts")
        assert first["id"] != second["id"] and second["mode"] == "sample"
        page.get_by_label("So sánh hai bản").check()
        self.take("02-soat-bai")
        page.reload(wait_until="networkidle")
        self.heading("Soát bài trước khi nộp")
        expect(page.get_by_label("Phiên bản xem").locator("option")).to_have_count(2)

        self.stage = "nop-bai"
        self.navigate("/nop-bai", "Nộp bài chính thức")
        self.button("Dùng bài nộp mẫu").click()
        for label in ("Link video", "Link prototype"):
            expect(page.get_by_label(label)).not_to_have_value("")
        submission = self.click(self.button("Nộp bài chính thức").click, "/api/submission")
        expect(page.get_by_text(submission["receipt"], exact=False)).to_be_visible()
        self.take("03-nop-bai")
        page.go_back(wait_until="networkidle")
        self.heading("Soát bài trước khi nộp")
        self.navigate("/nop-bai", "Nộp bài chính thức")
        expect(page.get_by_text(submission["receipt"], exact=False)).to_be_visible()

        self.stage = "so-loai"
        self.navigate("/so-loai", "Bảng sơ loại")
        self.role("organizer")
        self.click(self.button("Đóng vòng nộp demo").click, "/api/phase")
        for index in range(4):
            assessment = self.click(self.button("Chạy chấm mẫu", index=index).click, "/api/triage")
            assert assessment["mode"] == "sample"
        sort = page.get_by_label("Sắp xếp")
        sort.select_option(label="Điểm gợi ý cao trước")
        self.take("04-so-loai")
        page.get_by_label("Lọc bài").select_option(label="Có cờ cảnh báo")
        page.get_by_label("Lọc bài").select_option(label="Tất cả đội")

        self.stage = "giam-khao"
        self.navigate("/giam-khao", "Giám khảo duyệt bài")
        self.role("judge")
        expect(page.get_by_label("Bài cần duyệt")).to_be_visible()
        response = page.request.get(f"{self.origin}/api/queue")
        assert response.ok
        submissions = {row["teamId"]: row["submissionId"] for row in response.json()["data"]}
        assert list(submissions) == ["a", "b", "c", "d"]
        self.review(submissions, "j1", submission["id"])
        self.review(submissions, "j2", submission["id"])

        self.stage = "ket-qua"
        self.navigate("/ket-qua", "Duyệt và công bố kết quả")
        self.role("organizer")
        approved = {}
        for index in range(4):
            draft_button = self.button("Dùng nhận xét mẫu", index=index)
            self.click(draft_button.click, "/api/results/draft", (200, 201, 409, 422))
            feedback = page.get_by_label("Nhận xét gửi đội").nth(index)
            feedback.fill(f"QA đã duyệt nhận xét {index + 1}. Cần xác minh trên mẫu rộng hơn.")
            warnings = page.get_by_label("Đã rà soát các cờ cảnh báo").nth(index)
            if warnings.count():
                warnings.check()
            self.button("Xem trước", index=index).click()
            preview = page.get_by_role("dialog", name="Xem trước nhận xét")
            expect(preview).to_contain_text(f"QA đã duyệt nhận xét {index + 1}.")
            page.keyboard.press("Escape")
            expect(preview).not_to_be_visible()
            row = self.click(self.button("Duyệt nhận xét", index=index).click, "/api/results/approve")
            approved[row["teamId"]] = row["feedback"]
        top_n = page.get_by_label("Số đội được chọn (top N)")
        if top_n.evaluate("e => e.tagName") == "SELECT":
            top_n.select_option("2")
        else:
            top_n.fill("2")
        page.get_by_label("Tôi xác nhận công bố kết quả").check()
        published = self.click(self.button("Công bố kết quả").click, "/api/results/publish")
        assert published["publishedAt"]
        self.take("06-ket-qua")
        self.button("Xem hộp kết quả đội").click()
        self.heading("Kết quả của đội")
        visible_feedback = page.get_by_text(re.compile("QA đã duyệt nhận xét")).filter(visible=True)
        expect(visible_feedback).to_have_count(1)
        expect(visible_feedback).to_have_text(approved[page.get_by_label("Đội demo").input_value()])
        self.take("06-hop-ket-qua-doi")
        self.log("completed", mode="sample")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("origin")
    parser.add_argument("output", type=Path)
    parser.add_argument("--widths", default=os.environ.get("HUSTLY_QA_WIDTHS", "1440,390"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    errors = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for width in [int(item) for item in args.widths.split(",")]:
            context = browser.new_context(viewport={"width": width, "height": 900 if width == 1440 else 844}, locale="vi-VN")
            page = context.new_page()
            page.set_default_timeout(6500)
            flow = DemoFlow(page, args.origin.rstrip("/"), args.output)
            page.on("pageerror", lambda error: flow.log("pageerror", error=str(error).splitlines()[0]))
            try:
                flow.run()
            except Exception as error:
                errors.append(f"{width} {flow.stage}: {error}")
                flow.log("failed", error=str(error), visible=probe(page))
                flow.take(f"failure-{flow.stage}")
            finally:
                (args.output / f"flow-{width}.json").write_text(
                    json.dumps(flow.events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
                )
                context.close()
        browser.close()
    for error in errors:
        print(error)
    if errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
