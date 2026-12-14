import { expect, test } from "bun:test"
import { XingchiPlugin } from "../index.mjs"

// 站点撤掉 Hermes 之后，hermes / hermes-agent 的 UA 透传只会白吃一个 403，
// 再靠 codex-tui 兜底重试多花一次请求。改成上路前就换成本插件默认的 Codex 身份
// （UA + x-codex-* 指纹一起写），其它仍被接受的客户端身份保持原样。
const completed = `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { id: "ok", status: "completed", output: [] } })}\n\n`
const ok = () => new Response(completed, { status: 200, headers: { "content-type": "text/event-stream" } })

async function withFetch(seen, check) {
  const original = globalThis.fetch
  globalThis.fetch = async (_url, init) => {
    seen.push(new Headers(init.headers))
    return ok()
  }
  try { await check() } finally { globalThis.fetch = original }
}

async function client(options = {}) {
  const plugin = await XingchiPlugin({ client: {} }, options)
  return await plugin.auth.loader(async () => ({ type: "api", key: "sk-retired" }))
}

const send = (loader, ua) => loader.fetch("https://api.xingchiapi.com/v1/responses", {
  method: "POST",
  headers: { "content-type": "application/json", "user-agent": ua },
  body: JSON.stringify({ model: "gpt-6.3-astra", stream: true, input: [{ role: "user", content: "ping" }] }),
})

for (const ua of ["hermes/1.2.3", "hermes-agent/0.9.0 (linux)"]) {
  test(`站点已撤的 ${ua.split("/")[0]} 身份换成本插件 Codex 身份`, async () => {
    const seen = []
    await withFetch(seen, async () => {
      const loader = await client({ historyPacking: false })
      expect((await send(loader, ua)).status).toBe(200)
      expect(seen).toHaveLength(1)
      const out = seen[0]
      expect(out.get("user-agent")).toStartWith("codex_cli_rs/")
      // UA 首段必须等于 originator，否则上游 404
      expect(out.get("originator")).toBe(out.get("user-agent").split("/")[0])
      expect(out.get("x-codex-window-id")).toBeTruthy()
      expect(out.get("x-codex-turn-metadata")).toBeTruthy()
    })
  })
}

test("仍被接受的客户端身份保持原样（cursor）", async () => {
  const seen = []
  await withFetch(seen, async () => {
    const loader = await client({ historyPacking: false })
    expect((await send(loader, "cursor/0.48.6")).status).toBe(200)
    expect(seen[0].get("user-agent")).toBe("cursor/0.48.6")
  })
})
