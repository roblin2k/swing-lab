# Swing Lab as a container (e.g. for ZimaOS / CasaOS "Custom Install").
# The build downloads the pinned MediaPipe files and the pose model once and
# checks their hashes; the running container needs no internet access.
FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY scripts ./scripts
COPY public ./public
RUN node scripts/setup.mjs && chown -R node:node /app
USER node
ENV HOST=0.0.0.0 PORT=5173
EXPOSE 5173
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:5173/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "scripts/serve.mjs"]
