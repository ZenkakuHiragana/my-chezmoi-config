// node --test batches.test.ts
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { run, type Batch } from "./batches.ts";
import type { Target } from "./meilisearch.ts";
import { accepted, FakeMeilisearch, statuses, type Reply } from "./tests/fake-meilisearch.ts";

const docs = (label: string, ...ids: string[]): Batch => ({ label, kind: "documents", documents: ids.map((id) => ({ id })) });
async function capture(batches: Batch[], target: Target) {
  const out: string[] = [], err: string[] = [];
  const code = await run(batches, target, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err, summary: JSON.parse(out.at(-1)!) };
}

describe("run", () => {
  const fake = new FakeMeilisearch();
  before(() => fake.start());
  after(() => fake.server.close());
  beforeEach(() => { fake.requests = []; fake.replies = []; });

  it("sends every conversation before waiting once, then reports each from the task states", async () => {
    fake.replies.push(accepted(1), accepted(2), [200, { status: "succeeded" }],
      statuses({ uid: 1, status: "succeeded" }, { uid: 2, status: "failed", error: { message: "too long" } }));
    const result = await capture([docs("a", "1"), { label: "s", kind: "skipped" }, { label: "e", kind: "error", error: "broken" },
      docs("z"), docs("b", "2", "3")], fake.target);
    assert.equal(result.code, 1);
    assert.deepEqual(fake.requests.map((r) => r.method + " " + r.url), ["POST /indexes/conversations/documents?primaryKey=id",
      "POST /indexes/conversations/documents?primaryKey=id", "GET /tasks/2", "GET /tasks?uids=1,2&limit=2"]);
    assert.deepEqual(result.out, ["sent a task=1 docs=1", "ok z docs=0", "sent b task=2 docs=2", "wait task=2 conversations=2", "ok a docs=1",
      JSON.stringify({ conversations: 2, documents: 1, skipped: 1, failed: [{ label: "e", error: "broken" }, { label: "b", error: "too long", task: 2 }] })]);
    assert.deepEqual(result.err, ["failed e: broken", "failed b task=2: too long"]);
    assert.deepEqual(fake.requests.filter((r) => r.method === "POST").map((r) => r.body), [[{ id: "1" }], [{ id: "2" }, { id: "3" }]]);
  });

  it("still reads the task states when waiting for the last task fails", async () => {
    fake.replies.push(accepted(1), [500, { message: "down" }], statuses({ uid: 1, status: "succeeded" }));
    const result = await capture([docs("a", "1")], fake.target);
    assert.equal(result.code, 0);
    assert.deepEqual(result.err, ["wait task=1: HTTP 500: down"]);
    assert.ok(result.out.includes("ok a docs=1"));
  });

  it("reports pending and canceled tasks as failed without waiting again", async () => {
    fake.replies.push(accepted(1), accepted(2), [200, { status: "canceled" }],
      statuses({ uid: 1, status: "processing" }, { uid: 2, status: "canceled" }));
    const result = await capture([docs("a", "1"), docs("b", "2")], fake.target);
    assert.equal(result.code, 1);
    assert.deepEqual(result.err, ["failed a task=1: task 1 processing", "failed b task=2: task 2 canceled"]);
    assert.equal(fake.requests.length, 4);
  });

  it("sends the API key with every request only when one is set", async () => {
    for (const [apiKey, expected] of [["secret", "Bearer secret"], [undefined, undefined]] as const) {
      fake.requests = [];
      fake.replies.push(accepted(1), [200, { status: "succeeded" }], statuses({ uid: 1, status: "succeeded" }));
      assert.equal((await capture([docs("a", "1")], { ...fake.target, apiKey })).code, 0);
      assert.deepEqual(fake.requests.map((r) => r.authorization), [expected, expected, expected]);
    }
  });

  it("continues after HTTP errors and reports the last failed task", async () => {
    fake.replies.push([400, { message: "bad" }], [503, { message: "busy" }], accepted(3),
      [200, { status: "failed", error: { message: "embed" } }], statuses({ uid: 3, status: "failed", error: { message: "embed" } }));
    const result = await capture([docs("a", "1"), docs("b", "2"), docs("c", "3")], fake.target);
    assert.equal(result.code, 1);
    assert.deepEqual(result.err, ["failed a: HTTP 400: bad", "failed b: HTTP 503: busy", "failed c task=3: embed"]);
    assert.equal(fake.requests.length, 5);
  });

  it("counts each conversation as failed if the task states cannot be read", async () => {
    fake.replies.push(accepted(1), accepted(2), [200, { status: "succeeded" }], [500, { message: "down" }]);
    const result = await capture([docs("a", "1"), docs("b", "2")], fake.target);
    assert.equal(result.code, 1);
    assert.deepEqual(result.err, ["failed a task=1: HTTP 500: down", "failed b task=2: HTTP 500: down"]);
  });

  it("continues after connection errors", async () => {
    const closed = new FakeMeilisearch(); await closed.start();
    await new Promise<void>((done) => closed.server.close(() => done()));
    const result = await capture([docs("a", "1"), docs("b", "2")], closed.target);
    assert.equal(result.code, 1); assert.equal(result.err.length, 2);
    assert.match(result.err[0], /^failed a: Meilisearch に接続できない/);
  });

  it("returns 0 when nothing failed", async () => {
    fake.replies.push(accepted(9), [200, { status: "succeeded" }], statuses({ uid: 9, status: "succeeded" }));
    const result = await capture([docs("a", "1")], fake.target);
    assert.deepEqual([result.code, result.err, result.summary.documents], [0, [], 1]);
  });
});
