# SantAI chat app for Render. No npm dependencies.
# Files are uploaded flat; the web files are moved into public/ here.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY . ./
RUN mkdir -p public data && mv index.html santa.html kid.js santa.js app.css public/ \
 && rm -f Dockerfile render.yaml && chown -R node:node /app
USER node
EXPOSE 10000
CMD ["node", "server.js"]
