FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
ARG PORT=3000
ENV PORT=${PORT}
COPY . .
EXPOSE ${PORT}
CMD ["npm", "start"]
