// node --test meilisearch.test.ts
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { addDocuments, MeiliError, TaskFailed, targetFromEnv, taskStatuses, waitTask } from "./meilisearch.ts";
import { FakeMeilisearch, type Reply } from "./tests/fake-meilisearch.ts";


async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = "http://127.0.0.1:" + (server.address() as { port: number }).port;
  await new Promise((done) => server.close(done));
  return url;
}

describe("waiting on a slow answer", () => {
  it("stops with the reason of the given signal even while a request is in flight", async () => {
    const server = createServer((_request, response) => { setTimeout(() => response.end(JSON.stringify({ status: "succeeded" })), 1000); });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const target = { url: "http://127.0.0.1:" + (server.address() as { port: number }).port, index: "i" };
      await assert.rejects(waitTask(target, 1, AbortSignal.timeout(100)), (error) => error instanceof DOMException && error.name === "TimeoutError");
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });
});

describe("answers that are not JSON", () => {
  it("reports the status and the body on one line", async () => {
    const server = createServer((_request, response) => response.writeHead(502, { "Content-Type": "text/html" }).end("<html>\n<h1>Bad Gateway</h1>\n</html>\n"));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const target = { url: "http://127.0.0.1:" + (server.address() as { port: number }).port, index: "i" };
      await assert.rejects(addDocuments(target, []), (error) => error instanceof MeiliError && error.message === "HTTP 502: <html> <h1>Bad Gateway</h1> </html>");
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});

describe("aborting", () => {
  it("throws the caller's abort reason", async () => {
    const hang = createServer(() => {}); await new Promise<void>((done) => hang.listen(0, "127.0.0.1", done));
    const controller = new AbortController(), reason = new Error("stop");
    setTimeout(() => controller.abort(reason), 50);
    try { await assert.rejects(waitTask({ url: "http://127.0.0.1:" + (hang.address() as { port: number }).port, index: "x" }, 1, controller.signal), (error) => error === reason); }
    finally { hang.closeAllConnections(); hang.close(); }
  });
});

describe("targetFromEnv", () => {
  it("reads the same variables as session-search, with the same defaults", () => {
    assert.deepEqual(targetFromEnv({}), { url: "http://127.0.0.1:7700", index: "conversations", apiKey: undefined });
    assert.deepEqual(targetFromEnv({ MEILISEARCH_URL: "http://h:7700//", MEILISEARCH_INDEX: "i", MEILISEARCH_API_KEY: "k" }),
      { url: "http://h:7700", index: "i", apiKey: "k" });
    assert.equal(targetFromEnv({ MEILISEARCH_API_KEY: "" }).apiKey, undefined);
  });
});

describe("meilisearch", () => {
  const fake = new FakeMeilisearch();
  before(() => fake.start());
  after(() => fake.server.close());
  beforeEach(() => { fake.requests = []; fake.replies = []; fake.target.apiKey = undefined; });

  it("adds documents with id as the primary key and the key in the header, and returns the task number", async () => {
    fake.target.apiKey = "secret";
    fake.replies.push([202, { taskUid: 7 }]);
    assert.equal(await addDocuments(fake.target, [{ id: "a" }]), 7);
    assert.deepEqual(fake.requests, [{ method: "POST", url: "/indexes/conversations/documents?primaryKey=id", body: [{ id: "a" }], authorization: "Bearer secret" }]);
  });

  it("turns an HTTP error, an answer without a task number and a refused connection into MeiliError", async () => {
    fake.replies.push([400, { message: "bad document" }], [202, {}]);
    await assert.rejects(addDocuments(fake.target, []), (error) => error instanceof MeiliError && /HTTP 400: bad document/.test(error.message));
    await assert.rejects(addDocuments(fake.target, []), (error) => error instanceof MeiliError && /taskUid/.test(error.message));
    await assert.rejects(addDocuments({ url: await closedUrl(), index: "i" }, []), (error) => error instanceof MeiliError && /接続できない/.test(error.message));
  });

  it("waits until the task finishes, and fails with TaskFailed when it failed", async () => {
    fake.replies.push([200, { status: "enqueued" }], [200, { status: "succeeded" }], [200, { status: "failed", error: { message: "embedding failed" } }]);
    await waitTask(fake.target, 3, undefined, 1);
    assert.deepEqual(fake.requests.map((r) => r.url), ["/tasks/3", "/tasks/3"]);
    await assert.rejects(waitTask(fake.target, 4, undefined, 1), (error) => error instanceof TaskFailed && error.message === "embedding failed");
  });

  it("treats a canceled task as failed, with the task number as the reason", async () => {
    fake.replies.push([200, { status: "canceled" }]);
    await assert.rejects(waitTask(fake.target, 6, undefined, 1), (error) => error instanceof TaskFailed && error.message === "task 6 canceled");
  });

  it("reads task states in pages of 100 and maps them by number", async () => {
    const uids = Array.from({ length: 150 }, (_, i) => i + 1);
    fake.replies.push([200, { results: uids.slice(0, 100).map((uid) => ({ uid, status: "succeeded" })) }],
      [200, { results: [{ uid: 101, status: "failed" }] }]);
    const tasks = await taskStatuses(fake.target, uids);
    assert.equal(tasks.size, 101);
    assert.equal(tasks.get(101)?.status, "failed");
    assert.deepEqual(fake.requests.map((r) => r.url.split("&")[1]), ["limit=100", "limit=50"]);
  });
});
