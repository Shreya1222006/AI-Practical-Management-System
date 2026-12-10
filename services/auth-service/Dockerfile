FROM node:20-alpine
WORKDIR /usr/src/app
COPY . .
RUN npm install
RUN npm --prefix services/auth-service install
RUN npm --prefix services/auth-service run build
RUN npm prune --omit=dev && npm --prefix services/auth-service prune --omit=dev
EXPOSE 4010
CMD ["node","services/auth-service/dist/services/auth-service/src/index.js"]
