FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
ENV HOST=0.0.0.0 PORT=8080 PLANSKANN_DATA=/data
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 8080
CMD ["node", "server/server.js"]
