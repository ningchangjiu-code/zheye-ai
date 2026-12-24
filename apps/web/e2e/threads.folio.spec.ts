import { test, expect, type Page } from "@playwright/test";
import { mockResponsiveApp, responsiveProjects, responsiveUser } from "./fixtures-responsive";

const first = responsiveProjects[0];
const second = responsiveProjects[1];
const sessions = [
  { project_id: first.id, id: "one", title: "人物线" },
  { project_id: first.id, id: "two", title: "世界线" },
  { project_id: second.id, id: "three", title: "另一本" },
].map(row => ({ ...row, kind: "normal", updated_at: new Date().toISOString(), user_id: responsiveUser.id }));

async function mockThreads(page: Page) {
  await mockResponsiveApp(page);
  await page.setViewportSize({ width: 1540, height: 900 });
  await page.route("**/api/v1/chat/session/**", route => {
    const url = new URL(route.request().url());
    const [project, mode, target, method] = url.pathname.split("/session/")[1].split("/");
    const current = sessions.filter(row => row.project_id === project);
    const row = current.find(session => session.id === target) || current[0];
    if (mode === "list") return route.fulfill({ json: { sessions: current, has_more: false } });
    if (mode === "new") return route.fulfill({ json: { ...current[0], id: "temp", title: "局部追问", kind: "temporary", parent_session_id: "one" } });
    if (method === "recent") return route.fulfill({ json: target === "temp" ? [] : [{
      id: "a-" + target, session_id: target, role: "assistant", created_at: row.updated_at,
      content: row.title + "里的守塔人",
    }] });
    return route.fulfill({ json: row });
  });
  await page.route("**/api/auth/me/model-connection", route => route.fulfill({ json: {
    profiles: ["alpha", "beta"].map(model => ({ model, provider: "demo", id: model, reasoning_efforts: [], api_key_set: true })),
  } }));
  await page.route("**/api/v1/agent/runs/status**", route => route.fulfill({json: {state:"idle", run:null, runs:[]}}));
  await page.addInitScript(() => {
    const state = window as typeof window & {
      sent: { session_id: string }[];
      stops: string[];
      push: (id: string, text: string) => void;
      interrupt: (id: string) => void;
    };
    state.sent = [];
    state.stops = [];
    const connections = new Map<string, ReadableStreamDefaultController>();
    const encode = (frame: string) => new TextEncoder().encode(frame);
    state.interrupt = id => {
      const error = {
        code: "ERR_AGENT_RUN_FAILED", retryable: true, message: "生成回复时发生错误，请重试",
        unwritten_files: [{ id: "notes", title: "参考笔记" }],
      };
      connections.get(id)!.enqueue(encode("event: error\ndata: " + JSON.stringify(error) + "\n\n"));
      connections.get(id)!.close();
    };
    state.push = (id, text) => connections.get(id)!.enqueue(encode("event: content\ndata: " + JSON.stringify({text}) + "\n\n"));
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const path = String(input);
      if (path.endsWith("/agent/stream")) {
        const body = JSON.parse(String(init?.body));
        state.sent.push(body);
        const id = body.session_id;
        const stream = new ReadableStream({
          start(controller) {
            connections.set(id, controller);
            controller.enqueue(encode('event: session_started\ndata: {"session_id":"' + id + '"}\n\nevent: content_start\ndata: {}\n\n'));
            state.push(id, "正在推演" + id);
          },
        });
        return new Response(stream, { headers: { "Content-Type": "text/event-stream", "X-Agent-Run-ID": id, "X-Agent-Detach": "1" } });
      }
      if (path.endsWith("/agent/stop")) {
        const id = JSON.parse(String(init?.body)).agent_run_id;
        state.stops.push(id);
        connections.get(id)?.enqueue(encode("event: done\ndata: {}\n\n"));
        connections.get(id)?.close();
        return Response.json({stop_requested:true});
      }
      return original(input, init);
    };
  });
  await page.goto("/project/" + first.id);
  await expect(page.getByText("人物线里的守塔人")).toBeVisible();
}

test("continue an interrupted stream once with its receipt and keep the draft", async ({ page }) => {
  await mockThreads(page);
  const input = page.getByTestId("chat-input");
  await input.fill("核对两份资料");
  await input.press("Enter");
  await expect(page.getByTestId("message-list")).toContainText("正在推演one");
  await input.fill("先留在输入框");
  await page.evaluate(() => (window as unknown as { interrupt(id: string): void }).interrupt("one"));
  const alert = page.getByRole("alert").filter({ hasText: "参考笔记" });
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText("重试");
  const requests = () => page.evaluate(() => (window as unknown as { sent: unknown[] }).sent);
  expect(await requests()).toHaveLength(1);
  await alert.getByRole("button", { name: "继续完成" }).click();
  await expect.poll(requests).toHaveLength(2);
  const [, continuation] = await requests();
  expect(continuation).toMatchObject({ session_id: "one", metadata: { resume_from: "one" } });
  expect(continuation).not.toHaveProperty("metadata.retry_unanswered");
  expect(continuation).not.toHaveProperty("message", "核对两份资料");
  await expect(input).toHaveValue("先留在输入框");
});

test("keep three independent SSE connections over book and tab switches, stop only one", async ({ page }) => {
  await mockThreads(page);
  const input = page.getByTestId("chat-input");
  const feed = page.getByTestId("message-list");
  const send = async (id: string) => {
    await input.fill("请求" + id);
    await input.press("Enter");
    await expect(feed).toContainText("正在推演" + id);
  };
  await page.getByRole("button", {name:/选择模型.*alpha/}).click();
  await page.getByRole("button", {name:/beta/}).click();
  await send("one");
  await input.fill("甲的草稿");
  await page.getByRole("tab", { name:"对话", exact:true }).click();
  await page.getByRole("button", {name:/^世界线,/}).click();
  await expect(input).toHaveValue("");
  await send("two");
  await input.fill("乙的草稿");
  await page.getByRole("button", {name:"展开完整对话"}).click();
  await expect(page.getByTestId("editor-panel")).not.toBeVisible();
  if (process.env.FOLIO_SHOTS) await page.screenshot({path: process.env.FOLIO_SHOTS + "/full.jpg"});
  await page.getByRole("button", {name:"回到写作"}).click();
  if (process.env.FOLIO_SHOTS) await page.screenshot({path: process.env.FOLIO_SHOTS + "/side.jpg"});
  const switchTo = async (name:string) => {
    await page.locator("header button[aria-haspopup=true]").first().click();
    await page.getByTestId("project-switcher-dropdown").getByText(name, {exact:true}).click();
  };
  await switchTo(second.name);
  await expect(feed).toContainText("另一本里的守塔人");
  await send("three");
  await switchTo(first.name);
  await expect(input).toHaveValue("乙的草稿");
  await expect(feed).toContainText("正在推演two");
  await expect(feed).not.toContainText("正在推演three");
  await page.getByTestId("stop-button").click();
  await expect(page.getByTestId("stop-button")).toHaveCount(0);
  await page.locator(".fy-thread-tabs").getByText("人物线", {exact:true}).click();
  await expect(input).toHaveValue("甲的草稿");
  await expect(feed).toContainText("正在推演one");
  await expect(feed).not.toContainText("正在推演two");
  await page.evaluate(() => Reflect.get(window,"push")("one","再次输出"));
  await expect(feed).toContainText("再次输出");
  expect(await page.evaluate(() => Reflect.get(window,"stops"))).toEqual(["two"]);
  expect(await page.evaluate(() => Reflect.get(window,"sent"))).toMatchObject([
    {session_id:"one",project_id:first.id,metadata:{model:"beta"}},
    {session_id:"two",project_id:first.id,metadata:{model:"alpha"}},
    {session_id:"three",project_id:second.id,metadata:{model:"alpha"}},
  ]);
});

test("passage discussion sends only the selection, brings text to the original draft", async ({page}) => {
  await mockThreads(page);
  const input = page.getByTestId("chat-input");
  await input.fill("原稿");
  await page.getByText("人物线里的守塔人").click();
  await page.getByText("人物线里的守塔人").evaluate(el => {
    window.getSelection()!.removeAllRanges();
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection()!.addRange(range);
  });
  await page.getByRole("button",{name:"独立讨论"}).click({timeout:6000});
  await page.getByPlaceholder("想追问什么？").fill("如何称呼？");
  await page.getByRole("button",{name:"开始临时讨论"}).click();
  await expect(page.getByTestId("message-list")).toContainText("正在推演temp");
  await page.getByText("带回成果").click();
  await page.getByLabel("讨论内容").fill("叫他沈舟");
  await page.getByText("带回草稿").click();
  await expect(input).toHaveValue(/原稿.*叫他沈舟/s);
  expect(await page.evaluate(() => Reflect.get(window,"sent"))).toMatchObject([
    {session_id:"temp",selected_text:"人物线里的守塔人",message:"如何称呼？"},
  ]);
});

test("an upward scroll during generation holds the reading position", async ({ page }) => {
  await mockThreads(page);
  await page.getByTestId("chat-input").fill("模拟长回复");
  await page.getByTestId("chat-input").press("Enter");
  const feed = page.getByTestId("message-list");
  await expect(feed).toContainText("正在推演one");
  await page.evaluate(() => Reflect.get(window, "push")("one", "这是对话的内容。".repeat(600)));
  await expect.poll(() => feed.evaluate(el => el.scrollTop)).toBeGreaterThan(500);
  await feed.hover();
  await page.mouse.wheel(0, -480);
  await expect.poll(() => feed.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeGreaterThan(300);
  const before = await feed.evaluate(el => el.scrollTop);
  await page.evaluate(() => Reflect.get(window, "push")("one", "新内容。".repeat(80) + "已结束"));
  await expect(feed).toContainText("已结束");
  expect(await feed.evaluate(el => el.scrollTop)).toBeLessThanOrEqual(before + 2);
});

test("explicit history, cross-book files and memory permission reach one request only", async ({page}) => {
  await mockThreads(page);
  await page.getByRole("button", {name:/引用其他作品/}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name:"世界线" }).click();
  await dialog.getByPlaceholder(/检索对话原文/).fill("守塔");
  await dialog.getByLabel("选择资料来源").selectOption(second.id);
  await dialog.getByRole("button", {name:/第1章 /}).click();
  await dialog.getByRole("checkbox").check();
  await dialog.getByText("确认引用").click();
  const input = page.getByTestId("chat-input");
  await input.fill("请对比两份资料");
  await input.press("Enter");
  await expect(page.getByTestId("message-list")).toContainText("正在推演one");
  await page.getByTestId("stop-button").click();
  await expect(page.getByTestId("stop-button")).toHaveCount(0);
  await input.fill("再讨论一个问题");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => Reflect.get(window,"sent").length)).toBe(2);
  const sent = await page.evaluate(() => Reflect.get(window,"sent"));
  expect(sent[0].metadata).toMatchObject({
    history_session_ids:["two"], history_query:"守塔", allow_project_memory_write:true,
    cross_project_files:[{project_id:second.id,file_id:"draft-0"}],
  });
  for (const key of ["history_session_ids","history_query","allow_project_memory_write","cross_project_files"]) {
    expect(sent[1].metadata).not.toHaveProperty(key);
  }
});
