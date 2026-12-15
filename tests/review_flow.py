"""用临时浏览器和回环地址走一轮练习。运行 python3 tests/review_flow.py [截图目录]。"""
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else None


class LocalApp(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        pass


def test(browser, origin):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True,
                              has_touch=True, reduced_motion="reduce")
    page = ctx.new_page()
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(origin + "/src/01_head.html")  # 首次打开前放入同域的其他应用缓存
    page.evaluate("async () => {await caches.open('other-app');await caches.open('hm-2025-01-01')}")
    page.goto(origin + "/")
    page.evaluate("async () => {await navigator.serviceWorker.ready}")
    page.wait_for_function("navigator.serviceWorker.controller !== null")
    caches = page.evaluate("caches.keys()")
    assert "other-app" in caches and "hm-2025-01-01" not in caches, caches

    def shot(name):
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), name
        if OUT:
            OUT.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=str(OUT / (name + ".png")), animations="disabled")

    def tap(css):
        page.locator(css).tap()

    def state(kid):
        return page.evaluate("kid => JSON.parse(localStorage.hm_state_v1).profiles[kid]", kid)

    def question():
        return page.evaluate("() => {const q=__hm.quiz();return q.list[q.i]}")

    def choice(correct=False):
        q = question()
        i = next(i for i, v in enumerate(q["choices"]) if (str(v) == str(q["answer"])) == correct)
        page.locator("#q-choices .choice").nth(i).tap()

    second=ctx.new_page()
    second.goto(origin + "/")
    tap(".kid-card.da")
    shot("home")
    assert "加法" in page.inner_text("#task-title")
    tap("#home-parent")
    page.fill("#parent-ans", "0")
    tap("#parent-unlock")
    assert page.is_visible("#parent-err")
    tap("#parent-back")
    assert page.is_visible("#home-task") and not page.evaluate("__hm.gate.info().open")
    print("✓ 其他应用的离线缓存仍在，家长页输错可见提醒，直接返回仍在锁定的首页")

    tap("#home-task")
    assert "加法" in page.inner_text("#quiz-title")
    for i in range(10):
        assert page.inner_text("#quiz-count") == f"{i+1}/10"
        page.locator("#numpad button", has_text="0").tap()
        tap("#answer-ok")
        if i == 0:
            shot("guide")
        assert page.is_visible("#q-next") and not page.is_visible("#numpad")
        tap("#q-next")
    assert page.locator("#rs-wrong-items .item").count() == 10
    assert "0 / 10" in page.inner_text("#rs-detail")
    assert " + " in page.inner_text("#rs-wrong-items")
    assert len(state("da")["wrong"]) == 10
    shot("result")
    tap("#rs-review")
    assert len(page.evaluate("__hm.quiz().list")) == 10
    page.locator("#numpad button", has_text="0").tap()
    tap("#answer-ok")
    assert len(state("da")["wrong"]) == 10
    tap("#q-next")
    for digit in str(question()["answer"]):
        page.locator("#numpad button", has_text=digit).tap()
    tap("#answer-ok")
    page.reload()
    assert "9 道待复习" in page.inner_text("#task-kicker")
    shot("pending")
    tap("#home-task")
    assert len(page.evaluate("__hm.quiz().list")) == 5
    assert all(q["_key"] == "add100" for q in page.evaluate("__hm.quiz().list"))
    tap("#quiz-back")
    tap('.mod:has-text("星星奖章")')
    assert "重练答对 1 道" in page.inner_text("#wrongbook-card")
    page.once("dialog", lambda d: d.dismiss())
    tap("#wb-clear")
    assert len(state("da")["wrong"]) == 10
    print("✓ 错完 10 题，结算显示 10 个算式。再错不复制，改对一题刷新后还剩 9 题，取消清空保留原记录")

    tap("#screen-stars [data-back]")
    tap("#home-switch")
    tap(".kid-card.er")
    assert "数一数" in page.inner_text("#task-title")
    page.set_viewport_size({"width": 320, "height": 568})
    shot("small")
    tap('.mod:has-text("数到十")')
    tap("#mul-quiz")
    numeral = question()["answer"]
    choice()
    assert state("er")["stats"]["num10"]["total"] == 1
    tap("#quiz-back")
    tap("#home-task")
    assert question()["answer"] == numeral
    choice(True)
    page.wait_for_selector("#rs-home")
    tap("#rs-home")
    assert state("er")["wrong"][0]["reviewed"]
    assert len(state("da")["wrong"]) == 10
    assert state("er")["stats"]["num10"] == {"total": 2, "right": 1}
    print("✓ 二宝数字重练还是原字，重练答对记入原账，两个孩子的数据互不影响")

    tap('.mod:has-text("认字卡")')
    page.locator("#map-grid .map-item:not(.big)").first.tap()
    tap("#learn-quiz")
    key, word = question()["_key"], question()["_src"]["z"]
    choice()
    tap("#quiz-back")
    tap("#screen-map [data-back]")
    tap("#home-task")
    assert question()["_src"]["z"] == word and question()["_key"] == key
    # 在自动切题前立即离开并开始另一轮，旧题不能结算到新卷。
    page.evaluate("""() => {
      const q = __hm.quiz().list[0];
      document.querySelectorAll('#q-choices button')[q.choices.indexOf(q.answer)].click();
      document.getElementById('quiz-back').click();
      document.getElementById('home-task').click();
    }""")
    page.wait_for_timeout(2200)
    assert page.evaluate("__hm.quiz().i") == 0 and page.is_visible("#quiz-body")
    assert state("er")["stats"][key] == {"total": 2, "right": 1}
    print("✓ 分组认字保留原字和原组，退出不会串题")

    ctx.set_offline(True)
    page.reload()
    assert page.is_visible("#home-task")
    tap("#home-task")
    assert page.is_visible("#quiz-body")
    ctx.set_offline(False)
    # 另一个窗口从很早打开的选人页选人，不能抹掉主窗口的练习。
    ctx.set_offline(False)
    previous = state("da")
    second.locator(".kid-card.er").tap()
    assert state("da")["stats"] == previous["stats"] and state("da")["wrong"] == previous["wrong"]
    print("✓ 旧选人页换人不会覆盖另一页已记录的答题和错题")
    second.close()
    page.evaluate("localStorage.hm_state_v1 = '{bad-data'")
    page.reload()
    tap(".kid-card.da")
    assert page.is_visible("#save-warning")
    assert page.evaluate("localStorage.hm_state_v1") == "{bad-data"
    assert not errors, errors
    print("✓ 断网刷新可继续练习，损坏的存档原样保留，页面未抛异常")
    ctx.close()



def test_coach(browser, origin):
    """用临时档案混入不同来源的错题，按家长实际操作路径重练。"""
    ctx = browser.new_context(viewport={"width": 320, "height": 568}, is_mobile=True,
                              has_touch=True, reduced_motion="reduce")
    page = ctx.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(origin + "/")
    tap = page.tap
    group = page.locator("#coach-group")
    stars = '.mod:has-text("错题本")'

    def snapshot(name):
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), name
        if OUT:
            page.screenshot(path=str(OUT / (name + ".png")), animations="disabled")

    def child(k):
        return page.evaluate("k => JSON.parse(localStorage.hm_state_v1).profiles[k]", k)

    def question():
        return page.evaluate("() => {const q=__hm.quiz();return q.list[q.i]}")

    def right():
        q = question()
        if q.get("input"):
            for digit in str(q["answer"]):
                page.locator("#numpad button", has_text=digit).tap()
            tap("#answer-ok")
        else:
            i = next(i for i, x in enumerate(q["choices"]) if str(x) == str(q["answer"]))
            page.locator("#q-choices .choice").nth(i).tap()

    tap(".kid-card.da")
    tap(stars)
    assert page.is_visible("#screen-stars") and not page.is_visible("#coach")
    # 1 道已订正、2 道仅可回看、3 组不同账本。先让每一组都可在手机上选择。
    page.evaluate("""() => {
      const s = JSON.parse(localStorage.hm_state_v1);
      const math = id => ({src:{k:'math',id}, q:'17 + 13 = ?', a:'30', you:'20'});
      s.profiles.da.wrong = [
        {q:'早期记录',a:'3'}, {...math('rem'),reviewed:true}, math('count'),
        {src:{k:'hanzi',z:'两',group:'s1-xie-1'}, q:'两',a:'两人',you:'手心'},
        ...Array.from({length:4},()=>math('add100')),
        math('sub100'),math('sub100')];
      s.profiles.er.wrong = [{src:{k:'num',n:8},q:'八',a:'8',you:'7'}];
      localStorage.hm_state_v1 = JSON.stringify(s);
    }""")
    page.reload()
    tap(stars)
    assert group.locator("option").count() == 3
    assert group.input_value() == "math:add100" and "满 10 根" in page.inner_text("#coach-tip")
    assert "待复习 7 道" in page.inner_text("#wrongbook-card")
    assert "3 道同类题" in page.inner_text("#coach-start")
    assert page.locator("#coach-start").bounding_box()["y"] < 520
    snapshot("陪练-待复习最多")
    tap("#coach-book")
    assert page.evaluate("document.activeElement.id === 'wrongbook-card'")
    assert abs(page.locator("#wrongbook-card").bounding_box()["y"] - 40) < 3
    tap("#coach-start")
    assert [q["_key"] for q in page.evaluate("__hm.quiz().list")] == ["add100"] * 3
    tap("#quiz-back")
    group.select_option("math:sub100")
    assert "拆一捆" in page.inner_text("#coach-tip")
    tap("#coach-start")
    assert page.inner_text("#quiz-count") == "1/2" and question()["_key"] == "sub100"
    right()
    page.wait_for_function("__hm.quiz().i === 1")
    page.locator("#numpad button", has_text="9").tap()
    page.locator("#numpad button", has_text="9").tap()
    page.locator("#numpad button", has_text="9").tap()
    tap("#answer-ok")
    tap("#q-next")
    assert "这组还剩 1 道" in page.inner_text("#rs-detail")
    snapshot("陪练-一对一错")
    tap("#rs-review")
    assert page.inner_text("#quiz-count") == "1/1" and question()["_key"] == "sub100"
    tap("#quiz-back")
    assert group.input_value() == "math:sub100" and "1 道" in page.inner_text("#coach-start")
    tap("#coach-start")
    right()
    page.wait_for_selector("#rs-progress")
    assert "这组都答对" in page.inner_text("#rs-detail")
    tap("#rs-progress")
    assert group.input_value() == "math:add100" and group.locator("option").count() == 2
    assert child("da")["stats"]["sub100"] == {"total": 3, "right": 2}
    assert len(child("da")["wrong"]) == 10
    print("✓ 待复习最多的同类题优先，每批最多三道。切换题型、只重练本轮错题、结算返回与剩余数正确")

    group.select_option("hanzi:s1-xie-1")
    snapshot("陪练-认字分组")
    tap("#coach-start")
    assert question()["_src"]["z"] == "两" and question()["_key"] == "s1-xie-1"
    right()
    page.wait_for_selector("#rs-progress")
    tap("#rs-again")
    assert question()["_key"] == "s1-xie-1"
    right()
    page.wait_for_selector("#rs-progress")
    tap("#rs-progress")
    assert child("da")["stats"]["s1-xie-1"] == {"total": 2, "right": 2}
    assert group.is_disabled() and group.input_value() == "math:add100"
    before = child("da")
    tap("#screen-stars [data-back]")
    tap("#home-switch")
    tap(".kid-card.er")
    tap(stars)
    assert group.input_value() == "num" and "二宝" in page.inner_text("#coach-title")
    snapshot("陪练-认数字")
    tap("#coach-start")
    assert question()["answer"] == "8"
    right()
    page.wait_for_selector("#rs-progress")
    tap("#rs-progress")
    assert "已完成复习" in page.inner_text("#coach-title") and not page.is_visible("#coach-start")
    assert child("er")["wrong"][0]["reviewed"] and child("da") == before
    page.reload()
    tap(stars)
    assert "已完成复习" in page.inner_text("#coach-title")
    tap("#wb-redo")
    right()
    page.wait_for_selector("#rs-home")
    assert not page.is_visible("#rs-progress")
    assert not errors, errors
    print("✓ 认字分组、再来一次保留学科归属。换人后只练本人的原数字，完成并刷新后不再提示待练")
    ctx.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalApp) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with pw.chromium.launch(channel="chrome") as chrome:
            origin = "http://127.0.0.1:" + str(server.server_port)
            test(chrome, origin)
            test_coach(chrome, origin)
        server.shutdown()
