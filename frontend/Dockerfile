# Nettappen (app.bokbuzz.no) som statiske filer bak nginx på Cloud Run.
# Adressene bakes inn ved bygg; Supabase-nøkkelen er den offentlige «publishable/anon»-nøkkelen.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
ARG VITE_API_URL=https://api.bokbuzz.no
ARG VITE_SUPABASE_URL=https://ihmjkupqpgixmnguixds.supabase.co
ARG VITE_SUPABASE_ANON_KEY
ENV VITE_API_URL=$VITE_API_URL \
    VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY \
    VITE_AUTH_MODE=supabase
RUN test -n "$VITE_SUPABASE_ANON_KEY" || (echo "VITE_SUPABASE_ANON_KEY mangler" && exit 1)
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
