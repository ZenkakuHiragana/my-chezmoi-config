// node --test documents.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import { agyBatches, convertTranscript, fullTranscriptPath, readConversations, type AgyConversation } from "./documents.ts";
import { line, planner, tempRoot, transcriptFile, userInput, writeAgyData } from "./tests/fixture.ts";

const answered = [userInput(0, "q"), planner(1, "r")];

const root = tempRoot("agy-documents-");
after(() => rmSync(root, { recursive: true, force: true }));
let count = 0;
const MAIN: AgyConversation = { id: "c1", title: "題名", cwd: "C:\\work", isCli: true, isMain: true, hasSteps: true };

function convert(steps: (object | string)[], conversation = MAIN) {
  const dataDir = join(root, "d" + count++);
  writeAgyData(dataDir, [{ id: conversation.id, steps }]);
  return convertTranscript(transcriptFile(dataDir, conversation.id), conversation);
}

describe("fullTranscriptPath", () => {
  it("points at the full transcript agy writes, not the truncated one", () => {
    assert.equal(fullTranscriptPath(join("D", "agy"), "c1"), join("D", "agy", "brain", "c1", ".system_generated", "logs", "transcript_full.jsonl"));
  });
});

describe("convertTranscript", () => {
  it("makes one document per user input from the model's text, leaving out tool steps, system messages, compaction summaries and unanswered input", () => {
    const steps = [line(0, "SYSTEM_MESSAGE"), userInput(1, "最初の質問"), planner(2), planner(3, "  確認するね \n"), line(4, "GENERIC"),
      line(5, "ERROR_MESSAGE"), line(6, "CHECKPOINT", "{{ CHECKPOINT 0 }} 要約"), planner(7, "結論です"), line(8, "SYSTEM_MESSAGE"),
      userInput(9, "返答のない質問"), planner(10)];
    const dataDir = join(root, "d" + count++);
    writeAgyData(dataDir, [{ id: "c1", steps }]);
    const path = transcriptFile(dataDir, "c1");
    assert.deepEqual(convertTranscript(path, MAIN), [{
      id: "agy_c1_1", source: "agy", conversation_id: "c1", message_id: "c1_1", question: "最初の質問",
      reply: "確認するね\n\n結論です", cwd: "C:\\work", source_path: realpathSync.native(path),
      timestamp: Date.parse("2026-12-07T01:50:10Z"), title: "題名",
    }]);
  });

  it("omits title and timestamp when they are missing, and keeps a null cwd", () => {
    const { created_at: _, ...untimed } = userInput(0, "q");
    const [document] = convert([untimed, planner(1, "r")], { ...MAIN, title: undefined, cwd: null });
    assert.equal("title" in document, false);
    assert.equal("timestamp" in document, false);
    assert.equal(document.cwd, null);
  });

  it("keeps the text of a reply that also calls tools, without the tool calls or the thinking", () => {
    const [document] = convert([userInput(0, "q"), { ...planner(1), content: "調べるね" }, line(2, "GENERIC"), planner(3, "結論")]);
    assert.equal(document.reply, "調べるね\n\n結論");
  });

  it("orders replies by step index even when lines are written out of order", () => {
    const documents = convert([userInput(0, "q"), line(2, "GENERIC"), planner(3, "二つ目"), planner(1, "一つ目")]);
    assert.equal(documents[0].reply, "一つ目\n\n二つ目");
  });

  it("uses the later line for a rewritten step, so a rewind keeps ids unique", () => {
    const documents = convert([userInput(0, "q0"), planner(1, "r0"), userInput(2, "古い質問"), planner(3, "古い返答"),
      userInput(2, "新しい質問"), planner(3, "新しい返答")]);
    assert.deepEqual(documents.map((d) => [d.id, d.question, d.reply]), [["agy_c1_0", "q0", "r0"], ["agy_c1_2", "新しい質問", "新しい返答"]]);
  });

  it("drops an old user input that a rewind rewrote as another kind of step", () => {
    const documents = convert([userInput(0, "q0"), planner(1, "r0"), userInput(2, "捨てた質問"), planner(3, "捨てた返答"),
      line(2, "GENERIC"), planner(3, "新しい返答")]);
    assert.deepEqual(documents.map((d) => [d.id, d.question, d.reply]), [["agy_c1_0", "q0", "r0\n\n新しい返答"]]);
  });

  it("keeps old-branch steps that the rewind has not rewritten yet", () => {
    const documents = convert([userInput(0, "q"), planner(1, "古い1"), planner(2, "古い2"), userInput(0, "q"), planner(1, "新しい1")]);
    assert.equal(documents[0].reply, "新しい1\n\n古い2");
  });

  it("keeps a multi-line question as written", () => {
    const [document] = convert([userInput(0, "一行目\n\n二行目"), planner(1, "r")]);
    assert.equal(document.question, "一行目\n\n二行目");
  });

  it("takes only the user's text out of the wrapper and leaves out slash command expansions", () => {
    const [document] = convert([userInput(0, "/plan レビューして", undefined, "\n/plan is a [Slash Command]: <PLAN>Think carefully</PLAN>"), planner(1, "r")]);
    assert.equal(document.question, "/plan レビューして");
  });

  it("fails the conversation when a user input is not wrapped, so a format change is reported", () => {
    assert.throws(() => convert([{ ...userInput(0, "q"), content: "q" }, planner(1, "r")]), /<USER_REQUEST>/);
    assert.throws(() => convert([{ ...userInput(0, "q"), content: "<USER_REQUEST>\nq\n</USER_REQUEST>\n続きの文" }, planner(1, "r")]), /<USER_REQUEST>/);
  });

  it("fails the conversation when it has no user input at all, so a renamed step type is reported", () => {
    assert.throws(() => convert([{ ...userInput(0, "q"), type: "USER_MESSAGE" }, planner(1, "r")]), /USER_INPUT/);
  });

  it("fails on a non-integer step index of a user input or a model reply", () => {
    assert.throws(() => convert([{ ...userInput(0, "q"), step_index: "0" }, planner(1, "r")]), /USER_INPUT の step_index/);
    assert.throws(() => convert([userInput(0, "q"), { ...planner(1, "r"), step_index: 1.5 }]), /PLANNER_RESPONSE の step_index/);
  });

  it("skips a line of another kind whose step index is not an integer", () => {
    assert.equal(convert([userInput(0, "q"), { ...line(1, "GENERIC"), step_index: "x" }, planner(2, "r")]).length, 1);
  });

  it("keeps a complete last line that does not end with a newline", () => {
    assert.equal(convert([userInput(0, "q"), JSON.stringify(planner(1, "r"))])[0]?.reply, "r");
  });

  it("ignores an unterminated last line but fails on a broken line in the middle", () => {
    assert.equal(convert([userInput(0, "q"), planner(1, "r"), '{"step_index": 2, "type": "PLANN']).length, 1);
    assert.throws(() => convert([userInput(0, "q"), "{broken\n", planner(1, "r")]), /2 行目/);
  });
});

describe("readConversations", () => {
  it("reads id, title, the first workspace and what decides whether to send", () => {
    const dataDir = join(root, "list");
    const workspace = join(root, "ws");
    writeAgyData(dataDir, [
      { id: "a", title: "題名", workspace_uris: JSON.stringify([pathToFileURL(workspace).href, "file:///other"]), stepCount: 3 },
      { id: "b", workspace_uris: JSON.stringify(["not-a-uri"]), parent: "a", stepCount: 1 },
      { id: "c", workspace_uris: "broken", app: "antigravity" },
    ]);
    assert.deepEqual([...readConversations(dataDir).values()], [
      { id: "a", title: "題名", cwd: workspace, isCli: true, isMain: true, hasSteps: true },
      { id: "b", cwd: "not-a-uri", isCli: true, isMain: false, hasSteps: true },
      { id: "c", cwd: null, isCli: false, isMain: true, hasSteps: false },
    ]);
  });

  it("decodes a drive letter whose colon agy escaped", { skip: process.platform !== "win32" }, () => {
    const dataDir = join(root, "escaped");
    writeAgyData(dataDir, [{ id: "a", workspace_uris: JSON.stringify(["file:///f%3A/codes/repo"]) }]);
    assert.equal(readConversations(dataDir).get("a")?.cwd, "f:\\codes\\repo");
  });

  it("reads a URI that cannot become a path as no workspace instead of failing the whole list", () => {
    const dataDir = join(root, "bad-uri");
    writeAgyData(dataDir, [{ id: "a", workspace_uris: JSON.stringify(["file:///C:/100%"]) }, { id: "b" }]);
    assert.deepEqual([...readConversations(dataDir).keys()], ["a", "b"]);
    assert.equal(readConversations(dataDir).get("a")?.cwd, null);
  });

  it("fails when the list lacks a column it reads", () => {
    const dataDir = join(root, "old-schema");
    mkdirSync(dataDir);
    const db = new DatabaseSync(join(dataDir, "conversation_summaries.db"));
    db.exec("CREATE TABLE conversation_summaries (conversation_id text, title text, workspace_uris text, parent_conversation_id text, step_count integer)");
    db.close();
    assert.throws(() => readConversations(dataDir), /app_data_dir/);
  });

  it("fails without creating the list when it does not exist", () => {
    const dataDir = join(root, "empty");
    mkdirSync(dataDir);
    assert.throws(() => readConversations(dataDir), /unable to open/);
    assert.equal(existsSync(join(dataDir, "conversation_summaries.db")), false);
  });
});

describe("agyBatches", () => {
  const dataDir = join(root, "data");
  writeAgyData(dataDir, [
    { id: "b-main", steps: answered },
    { id: "a-main", steps: answered },
    { id: "c-sub", parent: "a-main", steps: answered },
    { id: "d-empty" },
    { id: "e-broken", steps: [userInput(0, "q"), "{broken\n", planner(1, "r")] },
    { id: "f-desktop", app: "antigravity", stepCount: 5 },
    { id: "g-lost", stepCount: 4 },
  ]);
  const summary = (ids?: string[]) => [...agyBatches(dataDir, ids)].map((batch) =>
    batch.label + " " + batch.kind + (batch.kind === "documents" ? " " + batch.documents.length : batch.kind === "error" ? " " + batch.error : ""));

  it("sends the CLI's main conversations with steps in id order, skips the rest and reports broken or missing transcripts", () => {
    assert.deepEqual(summary(), ["a-main documents 1", "b-main documents 1", "c-sub skipped", "d-empty skipped",
      "e-broken error Error: 2 行目が JSON として読めない", "f-desktop skipped",
      "g-lost error 記録が無い (" + join(dataDir, "brain", "g-lost", ".system_generated", "logs", "transcript_full.jsonl") + ")"]);
  });

  it("sends only the given conversations and reports an id the list does not have", () => {
    assert.deepEqual(summary(["c-sub", "nope", "b-main"]), ["c-sub skipped", "nope error 会話一覧に無い", "b-main documents 1"]);
  });

  it("reports one error when the conversation list cannot be read", () => {
    const empty = join(root, "no-list");
    mkdirSync(empty);
    const batches = [...agyBatches(empty)];
    assert.equal(batches.length, 1);
    assert.equal(batches[0].kind, "error");
    assert.equal(batches[0].label, join(empty, "conversation_summaries.db"));
  });
});
