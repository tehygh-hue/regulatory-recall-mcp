# Streamable HTTP runtime for @tehygh/regulatory-recall-mcp (stateless, POST /mcp)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY dist ./dist
COPY README.md smithery.yaml glama.json server.json ./
ENV MCP_TRANSPORT=http PORT=3000
EXPOSE 3000
CMD ["node", "dist/index.js", "--http"]
