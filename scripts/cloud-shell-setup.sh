#!/usr/bin/env bash
# ==============================================================================
# RaOne Suwa Seva (Ravana Tech) — Step 02 Google Cloud Shell Provisioning Script
# Architecture : Option A (Next.js SSR on Cloud Run + Firebase Hosting + Firestore)
# Policy       : Zero-Cost / Free-Tier Optimized (scale-to-zero + AR cleanup)
# Account      : hello.ravanatech@gmail.com | GCP Project: ravanatek
# Firestore DB : suwaseva-db (asia-southeast1)
# Hosting Site : raone-suwa-seva (raone-suwa-seva.web.app)
# ==============================================================================

set -euo pipefail

PROJECT_ID="ravanatek"
REGION="asia-southeast1"
DB_ID="suwaseva-db"
SERVICE_NAME="raone-suwa-seva"
HOSTING_SITE="raone-suwa-seva"
AR_REPO="cloud-run-source-deploy"
DEPLOYER_SA="raone-github-deployer@${PROJECT_ID}.iam.gserviceaccount.com"

echo "=== [1/7] Setting active GCP project to ${PROJECT_ID} ==="
gcloud config set project "${PROJECT_ID}"

echo "=== [2/7] Enabling required Google Cloud & Firebase APIs ==="
gcloud services enable \
  firestore.googleapis.com \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  firebase.googleapis.com \
  firebasehosting.googleapis.com \
  identitytoolkit.googleapis.com

echo "=== [3/7] Creating Firestore database '${DB_ID}' in ${REGION} (if not exists) ==="
if gcloud firestore databases describe --database="${DB_ID}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
  echo "Firestore database '${DB_ID}' already exists — skipping creation."
else
  gcloud firestore databases create \
    --database="${DB_ID}" \
    --location="${REGION}" \
    --type=firestore-native \
    --project="${PROJECT_ID}"
fi

echo "=== [4/7] Ensuring Artifact Registry repo + Zero-Cost cleanup policy ==="
if ! gcloud artifacts repositories describe "${AR_REPO}" --location="${REGION}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
  gcloud artifacts repositories create "${AR_REPO}" \
    --repository-format=docker \
    --location="${REGION}" \
    --description="Cloud Run container images (Zero-Cost policy)" \
    --project="${PROJECT_ID}"
fi

cat > /tmp/ar-cleanup-policy.json <<'EOF'
[
  {
    "name": "keep-latest-2-versions",
    "action": {"type": "Keep"},
    "mostRecentVersions": {
      "keepCount": 2
    }
  },
  {
    "name": "delete-old-untagged",
    "action": {"type": "Delete"},
    "condition": {
      "olderThan": "86400s"
    }
  }
]
EOF

gcloud artifacts repositories set-cleanup-policies "${AR_REPO}" \
  --location="${REGION}" \
  --policy=/tmp/ar-cleanup-policy.json \
  --project="${PROJECT_ID}"
rm -f /tmp/ar-cleanup-policy.json

echo "=== [5/7] Building & Deploying '${SERVICE_NAME}' to Cloud Run (Zero-Cost scale-to-zero) ==="
gcloud run deploy "${SERVICE_NAME}" \
  --source=. \
  --region="${REGION}" \
  --platform=managed \
  --allow-unauthenticated \
  --min-instances=0 \
  --max-instances=2 \
  --memory=512Mi \
  --cpu=1 \
  --cpu-throttling \
  --concurrency=80 \
  --timeout=60 \
  --set-env-vars="NODE_ENV=production,NEXT_PUBLIC_CURRENCY=USD,NEXT_PUBLIC_FIREBASE_PROJECT_ID=${PROJECT_ID},NEXT_PUBLIC_FIREBASE_DATABASE_ID=${DB_ID}" \
  --project="${PROJECT_ID}"

echo "=== [6/7] Deploying Firestore Security Rules, Indexes & Firebase Hosting ==="
npx --yes firebase-tools@latest deploy \
  --only firestore,hosting \
  --project="${PROJECT_ID}"

echo "=== [7/7] Granting CI/CD permissions to ${DEPLOYER_SA} (if SA exists) ==="
if gcloud iam service-accounts describe "${DEPLOYER_SA}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
  for ROLE in \
    "roles/run.admin" \
    "roles/iam.serviceAccountUser" \
    "roles/artifactregistry.writer" \
    "roles/cloudbuild.builds.editor" \
    "roles/storage.admin" \
    "roles/datastore.owner" \
    "roles/firebaserules.admin" \
    "roles/firebasehosting.admin" \
    "roles/serviceusage.serviceUsageConsumer"; do
    gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
      --member="serviceAccount:${DEPLOYER_SA}" \
      --role="${ROLE}" \
      --condition=None \
      --quiet >/dev/null
  done
  echo "Verified IAM roles on ${DEPLOYER_SA}."
else
  echo "Service account ${DEPLOYER_SA} not found — skipping optional CI IAM grant."
fi

CLOUD_RUN_URL=$(gcloud run services describe "${SERVICE_NAME}" --region="${REGION}" --project="${PROJECT_ID}" --format='value(status.url)')
echo ""
echo "=============================================================================="
echo "DEPLOYMENT COMPLETE — RaOne Suwa Seva (Ravana Tech)"
echo "  Live Hosting URL : https://${HOSTING_SITE}.web.app"
echo "  Cloud Run URL    : ${CLOUD_RUN_URL}"
echo "  Firestore DB     : ${DB_ID} (${REGION})"
echo ""
echo "NEXT MANUAL CHECK IN FIREBASE CONSOLE (Authentication -> Settings):"
echo "  1. Enable Sign-in providers: Google + Email/Password"
echo "  2. Add Authorized Domains:"
echo "     - ${HOSTING_SITE}.web.app"
echo "     - ${HOSTING_SITE}.firebaseapp.com"
echo "     - ${CLOUD_RUN_URL#https://}"
echo "=============================================================================="
