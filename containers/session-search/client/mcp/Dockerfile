# 会話索引を読み取りだけで使う MCP サーバー。TypeScript は node の型除去でそのまま動かす。
FROM node:26.14.0-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
# 検索結果の題名の日付をこの時刻帯の暦日にする（ツールの説明が日本時間と約束している）。
ENV TZ=Asia/Tokyo
USER node
EXPOSE 8000
CMD ["node", "src/server.ts"]
