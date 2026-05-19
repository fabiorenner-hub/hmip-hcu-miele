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
EXPOSE 8765

ARG PLUGIN_ID=de.example.miele.plugin
ARG HCU_HOST=host.containers.internal

ENV PLUGIN_ID=${PLUGIN_ID} \
    HCU_HOST=${HCU_HOST} \
    HTTP_PORT=8765 \
    DATA_DIR=/data \
    TOKEN_FILE=/TOKEN

ENTRYPOINT ["node", "src/index.js"]

LABEL de.eq3.hmip.plugin.metadata="{\"pluginId\":\"de.example.miele.plugin\",\"issuer\":\"Fabio Renner\",\"version\":\"1.2.0\",\"hcuMinVersion\":\"1.4.7\",\"scope\":\"CLOUD\",\"friendlyName\":{\"en\":\"Miele Appliances\",\"de\":\"Miele Hausgeraete\"},\"description\":{\"en\":\"Integrates Miele appliances (oven, dishwasher, washer, dryer, fridge, coffee machine, etc.) with the Homematic IP system. GitHub: https://github.com/fabiorenner-hub/hmip-hcu-miele - Donate via PayPal: https://www.paypal.com/donate/?hosted_button_id=JPZRATUUHRT5C\",\"de\":\"Bindet Miele Hausgeraete (Backofen, Geschirrspueler, Waschmaschine, Trockner, Kuehlschrank, Kaffeemaschine usw.) in das Homematic IP System ein. GitHub: https://github.com/fabiorenner-hub/hmip-hcu-miele - Spenden via PayPal: https://www.paypal.com/donate/?hosted_button_id=JPZRATUUHRT5C\"},\"settings\":[],\"changelog\":\"1.2.0 - Plugin icon, GitHub link and PayPal donation hint added to plugin metadata, README and HCU description.\\n1.1.0 - Earlier release.\",\"logsEnabled\":true}"
