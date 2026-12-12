// node --test search.test.ts
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { buildSearchBody, dayStart, embedderName, getDocument, InputError, mergeSearches, NotFoundError, pageWithoutCopies, search, type Hit } from "./search.ts";
import { FakeMeilisearch } from "./tests/fake-meilisearch.ts";

// 2026-12-08T15:30:00Z は Asia/Tokyo で 2026-12-09 00:30。
const TS = Date.UTC(2026, 11, 8, 15, 30);
const hit = (id: string, conversation_id: string, extra: Partial<Hit> = {}): Hit =>
  ({ id, conversation_id, source: "pi", message_id: id, timestamp: TS, question: id, _formatted: { question: id, reply: "" }, ...extra });

describe("pure parts", () => {
  it("drops second and later copies of the same message in other conversations, but not documents without a time or a message id", () => {
    const a = hit("pi_c1_m1", "c1", { message_id: "m1" });
    const copy = { ...a, id: "pi_c9_m1", conversation_id: "c9" };
    const noTime = { ...a, id: "pi_c8_m1", conversation_id: "c8", timestamp: undefined };
    const noMessage = { ...a, id: "pi_c6_x", conversation_id: "c6", message_id: undefined };
    const noMessageElsewhere = { ...noMessage, id: "pi_c5_x", conversation_id: "c5" };
    assert.deepEqual(pageWithoutCopies([a, copy, noTime, { ...noTime, id: "pi_c7_m1" }, noMessage, noMessageElsewhere], 0).map((h) => h.id),
      ["pi_c1_m1", "pi_c8_m1", "pi_c7_m1", "pi_c6_x", "pi_c5_x"]);
  });

  it("uses hits before the page for the copy check, and counts offset in the candidates", () => {
    const a = hit("a", "ca"), aCopy = { ...a, id: "a2", conversation_id: "cb" }, b = hit("b", "cc");
    assert.deepEqual(pageWithoutCopies([a, aCopy, b], 1).map((h) => h.id), ["b"]);
  });

  it("merges several searches rank by rank, joining the same conversation and copies, keeping which queries hit", () => {
    const a = [hit("x1", "cx"), hit("y1", "cy")];
    const b = [hit("x2", "cx"), hit("z1", "cz"), { ...hit("y1", "cy2") }];
    assert.deepEqual(mergeSearches([a, b], ["qa", "qb"], false).map((m) => [m.hit.id, m.queries]),
      [["x1", ["qa", "qb"]], ["y1", ["qa", "qb"]], ["z1", ["qb"]]]);
    // 会話の中では、同じやり取りだけをまとめる。
    assert.deepEqual(mergeSearches([a, b], ["qa", "qb"], true).map((m) => m.hit.id), ["x1", "x2", "y1", "z1"]);
  });

  it("accepts only real YYYY-MM-DD dates, and until includes that day", { skip: Intl.DateTimeFormat().resolvedOptions().timeZone !== "Asia/Tokyo" }, () => {
    assert.equal(dayStart("2026-12-09", false), Date.UTC(2026, 11, 8, 15));
    assert.equal(dayStart("2026-12-09", true), Date.UTC(2026, 11, 9, 15));
  });

  it("rejects dates that do not exist or are not YYYY-MM-DD", () => {
    for (const bad of ["2026-02-30", "2026-1-1", "昨日"]) assert.throws(() => dayStart(bad, false), (error) => error instanceof InputError && /YYYY-MM-DD/.test(error.message));
  });

  it("builds a search that mixes text and meaning per conversation, or lists the oldest first for an empty query", () => {
    const body = buildSearchBody("A1", "ruri", { limit: 7, offset: 3, filter: ["f"], inConversation: false, withQuestion: true });
    assert.deepEqual([body.limit, body.offset, body.filter, (body as any).distinct], [7, 3, ["f"], "conversation_id"]);
    assert.deepEqual((body as any).hybrid, { embedder: "ruri", semanticRatio: 0.5 });
    assert.ok(body.attributesToRetrieve.includes("question"));
    const browse = buildSearchBody("", undefined, { limit: 5, offset: 0, filter: [], inConversation: true, withQuestion: false });
    assert.deepEqual([(browse as any).sort, (browse as any).hybrid, (browse as any).distinct], [["timestamp:asc"], undefined, undefined]);
    assert.equal(browse.attributesToRetrieve.includes("question"), false);
  });
});

describe("talking to Meilisearch", () => {
  const fake = new FakeMeilisearch();
  before(() => fake.start());
  after(() => fake.server.close());
  beforeEach(() => { fake.requests = []; fake.replies = []; });

  it("excludes the given conversations only when no conversation is chosen, and asks for the question only when told", async () => {
    fake.replies.push([200, { ruri: {} }], [200, { hits: [] }]);
    const outcome = await search(fake.target, { queries: ["q"], limit: 5, offset: 0, exclude: ["now-pi", "now-agy"] });
    assert.deepEqual(outcome, { entries: [], multiple: false, empty: "none" });
    const body = fake.requests[1].body as any;
    assert.deepEqual(body.filter, ['conversation_id != "now-pi"', 'conversation_id != "now-agy"']);
    assert.equal(body.attributesToRetrieve.includes("question"), false);
    fake.requests = [];
    const uuid = "01a258a4-553b-72fe-a493-a3ab09498396";
    fake.replies.push([200, { hits: [] }]);
    await search(fake.target, { queries: [""], conversation: uuid, limit: 5, offset: 2, exclude: ["now-pi"], withQuestion: true });
    assert.deepEqual((fake.requests[0].body as any).filter, ['conversation_id = "' + uuid + '"']);
    assert.ok((fake.requests[0].body as any).attributesToRetrieve.includes("question"));
  });

  it("tells why the result is empty: only copies on this page, past the end, or nothing", async () => {
    const a = hit("a", "ca"), aCopy = { ...a, id: "a2", conversation_id: "cb" };
    fake.replies.push([200, { ruri: {} }], [200, { hits: [a, aCopy] }], [200, { ruri: {} }], [200, { hits: [a] }]);
    assert.equal((await search(fake.target, { queries: ["q"], limit: 1, offset: 1 })).empty, "duplicates");
    assert.equal((await search(fake.target, { queries: ["q"], limit: 1, offset: 1 })).empty, "end");
  });

  it("checks the request before asking Meilisearch", async () => {
    await assert.rejects(search(fake.target, { queries: [], sort: "relevance", limit: 1, offset: 0 }), InputError);
    await assert.rejects(search(fake.target, { queries: [""], limit: 1, offset: 0 }), /空の検索語/);
    await assert.rejects(search(fake.target, { queries: ["x"], since: "2026-13-01", limit: 1, offset: 0 }), /YYYY-MM-DD/);
    assert.deepEqual(fake.requests, []);
  });

  it("turns a missing document into NotFoundError, does not send . or .., and passes other errors through", async () => {
    fake.replies.push([404, { message: "Document x not found.", code: "document_not_found" }], [404, { message: "Index missing not found.", code: "index_not_found" }]);
    await assert.rejects(getDocument(fake.target, "x/y", "id"), (error) => error instanceof NotFoundError && error.message === "見つかりません: x/y");
    await assert.rejects(getDocument(fake.target, "x", "id"), (error) => !(error instanceof InputError) && error.message === "HTTP 404: Index missing not found.");
    assert.deepEqual(fake.requests.map((r) => r.url), ["/indexes/conversations/documents/x%2Fy?fields=id", "/indexes/conversations/documents/x?fields=id"]);
    fake.requests = [];
    for (const id of [".", ".."]) await assert.rejects(getDocument(fake.target, id, "id"), NotFoundError);
    assert.deepEqual(fake.requests, []);
  });

  it("refuses to choose when the index does not have exactly one embedder", async () => {
    fake.replies.push([200, { a: {}, b: {} }], [200, {}]);
    await assert.rejects(embedderName(fake.target), /複数/);
    await assert.rejects(embedderName(fake.target), /ありません/);
  });
});
