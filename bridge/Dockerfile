FROM node:24-alpine

WORKDIR /app

# Take 'package-roon_bridge.json' from the host and rename it to 'package.json' inside the container
COPY package-roon_bridge.json ./package.json

# Install git so npm can clone the required GitHub dependencies
RUN apk add --no-cache git

# Install dependencies
RUN npm install

# Copy ONLY the bridge script into the container
COPY bridge-index.js ./

ENV PORT=3000
EXPOSE 3000

# Start the bridge
CMD ["node", "bridge-index.js"]
