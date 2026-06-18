# Dokploy Deployment Guide

This project has been heavily optimized for deployment on a single VPS using Dokploy, utilizing a Dockerfile, Nixpacks compatibility, and persistent SQLite storage via Prisma.

Follow these steps exactly to deploy your e-commerce platform:

## 1. Push your code to GitHub
Commit all the new changes (including the `Dockerfile`, `.dockerignore`, and `start.sh`) and push them to your GitHub repository.

## 2. Create the Application in Dokploy
1. Open your Dokploy Dashboard and navigate to your **Project** -> **Environment**.
2. Click **Add Application**.
3. Select **GitHub** as your provider and select the repository containing this e-commerce project.
4. Set the **Branch** to `main` (or whichever branch you pushed to).

## 3. Configure the Build & Environment
1. Under the **Build Type**, select **Dockerfile** (Dokploy will automatically detect the `Dockerfile` present in the repository).
2. Go to the **Environment** tab in your Dokploy application settings.
3. Add the following critical environment variables:
   - `JWT_SECRET` = (Generate a long, random, secure string. Do not lose this!)
   - `NODE_ENV` = `production`
   - `PORT` = `3000`

## 4. Create a Persistent Volume (CRITICAL)
> [!WARNING]
> If you skip this step, your SQLite database (`prod.db`) will be destroyed, and all your users, products, and orders will be deleted every time you deploy an update!

1. Go to the **Volumes** or **Storage** tab in your Dokploy application settings.
2. Add a new volume mount:
   - **Mount Path (Container Path):** `/app/data`
   - **Host Path (or Volume Name):** `refurb_db_data` (or any persistent volume name you prefer)

## 5. Deploy & Map your Domain
1. Go to the **Deployments** tab and click **Deploy**.
2. Wait for Dokploy to build the Docker image and spin up the container. 
   *(Note: The `start.sh` script will automatically initialize the database schema and seed the initial products on startup).*
3. Once running, go to the **Domains** tab.
4. Add your custom domain (e.g., `refurb.in` or `api.refurb.in`).
5. Ensure the **Container Port** is set to `3000`.
6. Enable the **Let's Encrypt / SSL** toggle to automatically generate your HTTPS certificates.

Your highly secure, performance-optimized, production-ready application is now live!
