// テスト用の偽の Meilisearch。受けた要求（本文も）を記録し、積んだ応答を順に返す。積んだ応答が無ければ 500。
import { createServer } from "node:http";
import type { Target } from "../meilisearch.ts";

export type Reply = [number, unknown];

export class FakeMeilisearch {
  requests: { method: string; url: string; body: unknown; authorization?: string }[] = [];
  replies: Reply[] = [];
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => text += chunk);
    request.on("end", () => {
      this.requests.push({ method: request.method!, url: request.url!, body: text ? JSON.parse(text) : undefined, authorization: request.headers.authorization });
      const [status, body] = this.replies.shift() ?? [500, { message: "no reply queued" }];
      response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    });
  });
  target: Target = { url: "", index: "conversations" };
  async start() {
    await new Promise<void>((done) => this.server.listen(0, "127.0.0.1", done));
    this.target.url = "http://127.0.0.1:" + (this.server.address() as { port: number }).port;
  }
}

export const accepted = (taskUid: number): Reply => [202, { taskUid }];
export const statuses = (...results: object[]): Reply => [200, { results }];
