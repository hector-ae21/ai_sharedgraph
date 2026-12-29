# The dependency is plain JavaScript, so it is installed on the platform that
# builds.
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS dependencies
WORKDIR /opt/sharedgraph
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
  && mkdir /opt/commands \
  && ln -s /opt/sharedgraph/bin/sharedgraph.js /opt/commands/sharedgraph

# dist/ comes built from the context. The graphs are read with Git and their
# signatures with ssh-keygen. The projects a user mounts belong to another user,
# which Git refuses unless they are marked as safe. Python and graphify are left
# out: the image queries graphs and does not build them.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
LABEL org.opencontainers.image.title="Sharedgraph" \
  org.opencontainers.image.description="Query the code graphs shared through Git, from a terminal or over MCP" \
  org.opencontainers.image.source="https://github.com/hector-ae21/ai_sharedgraph" \
  org.opencontainers.image.licenses="Apache-2.0" \
  org.opencontainers.image.documentation="https://github.com/hector-ae21/ai_sharedgraph#readme"
RUN apk add --no-cache git openssh-keygen \
  && git config --system safe.directory '*' \
  && install -d -o node -g node -m 700 /home/node/.sharedgraph
COPY --from=dependencies /opt/sharedgraph/node_modules /opt/sharedgraph/node_modules
COPY --from=dependencies /opt/commands/ /usr/local/bin/
COPY package.json LICENSE /opt/sharedgraph/
COPY --chmod=755 bin /opt/sharedgraph/bin
COPY dist /opt/sharedgraph/dist
WORKDIR /work
USER 1000:1000
ENTRYPOINT ["node", "/opt/sharedgraph/bin/sharedgraph.js"]
