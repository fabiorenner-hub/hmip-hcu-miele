# Plugin image for the Homematic IP Home Control Unit (HCU)
# Builds an ARM64 (HCU runs ARM64) Alpine + Node.js container.
FROM --platform=linux/arm64 ghcr.io/homematicip/alpine-node-simple:0.0.1

WORKDIR /app

# Install dependencies first (better Docker layer caching)
COPY package*.json ./
RUN npm install --omit=dev

# Copy plugin source and assets
COPY src ./src
COPY public ./public

# Expose the embedded HTTP server (config callback + debug dashboard).
# The HCU maps this port 1:1 to the LAN.
EXPOSE 8765

# Default plugin id and HCU host inside the container.
# Override with --build-arg or by editing the Dockerfile if needed.
ARG PLUGIN_ID=de.example.miele.plugin
ARG HCU_HOST=host.containers.internal

ENV PLUGIN_ID=${PLUGIN_ID} \
    HCU_HOST=${HCU_HOST} \
    HTTP_PORT=8765 \
    DATA_DIR=/data \
    TOKEN_FILE=/TOKEN

ENTRYPOINT ["node", "src/index.js"]

# Plugin metadata required by the HCU.
LABEL de.eq3.hmip.plugin.metadata=\
'{\
    "pluginId": "de.example.miele.plugin",\
    "issuer": "Community",\
    "version": "1.0.0",\
    "hcuMinVersion": "1.4.7",\
    "scope": "CLOUD",\
    "friendlyName": {\
        "en": "Miele Appliances",\
        "de": "Miele Hausgeräte"\
    },\
    "description": {\
        "en": "Integrates Miele appliances (oven, dishwasher, washer, dryer, fridge, coffee machine, etc.) with the Homematic IP system.",\
        "de": "Bindet Miele Hausgeräte (Backofen, Geschirrspüler, Waschmaschine, Trockner, Kühlschrank, Kaffeemaschine usw.) in das Homematic IP System ein."\
    },\
    "logsEnabled": true\
}'
