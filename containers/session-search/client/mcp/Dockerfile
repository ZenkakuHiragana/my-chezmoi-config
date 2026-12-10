# 会話索引を読み取りだけで使う MCP サーバー。TypeScript は node の型除去でそのまま動かす。
# ビルドの範囲（context）は containers/session-search/client/。検索の手順を session.sh と共有する lib/ を一緒に入れる。
# 入れるファイルは同じフォルダの Dockerfile.dockerignore で決める。
FROM node:26.14.0-alpine
WORKDIR /app
COPY mcp/package.json mcp/package-lock.json ./mcp/
RUN cd mcp && npm ci --omit=dev
COPY lib ./lib
COPY mcp/src ./mcp/src
# 検索結果の題名の日付をこの時刻帯の暦日にする（ツールの説明が日本時間と約束している）。
ENV TZ=Asia/Tokyo
USER node
EXPOSE 8000
CMD ["node", "mcp/src/server.ts"]
