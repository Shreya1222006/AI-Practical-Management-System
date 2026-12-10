FROM node:20-alpine

ARG SERVICE_NAME
ARG ENTRY_FILE

WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm install
COPY libs ./libs
COPY services/${SERVICE_NAME} ./services/${SERVICE_NAME}
RUN npm --prefix services/${SERVICE_NAME} install
RUN npm --prefix services/${SERVICE_NAME} run build
RUN npm prune --omit=dev && npm --prefix services/${SERVICE_NAME} prune --omit=dev

ENV SERVICE_NAME=${SERVICE_NAME}
ENV ENTRY_FILE=${ENTRY_FILE}
EXPOSE 4000
CMD ["sh", "-c", "node /workspace/services/${SERVICE_NAME}/${ENTRY_FILE}"]