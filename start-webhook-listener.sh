#!/bin/bash

# Stripe Webhook Listener Setup Script
# This script starts the Stripe CLI webhook listener and displays the signing secret

echo "🔧 Starting Stripe Webhook Listener..."
echo ""
echo "Prerequisites:"
echo "  ✅ Stripe CLI is installed"
echo "  ✅ You are authenticated with 'stripe login'"
echo ""
echo "This script will:"
echo "  1. Start listening for Stripe webhook events"
echo "  2. Forward them to your local dev server (localhost:3000)"
echo "  3. Display the webhook signing secret"
echo ""
echo "Steps:"
echo "  1. When prompted, authenticate with Stripe (browser will open)"
echo "  2. Copy the webhook signing secret shown below"
echo "  3. Add it to web/.env.local: STRIPE_WEBHOOK_SECRET=\"your_secret\""
echo "  4. Keep this terminal running while testing"
echo "  5. Test with the booking form on http://localhost:3000/book"
echo ""
echo "Press Enter to continue..."
read

# Check if Stripe CLI is installed
if ! command -v stripe &> /dev/null; then
  echo "❌ Stripe CLI not found. Install it first:"
  echo "   brew install stripe/stripe-cli/stripe"
  exit 1
fi

echo ""
echo "🚀 Starting webhook listener..."
echo "Forwarding events to: localhost:3000/api/webhooks/stripe"
echo ""

stripe listen --forward-to localhost:3000/api/webhooks/stripe

echo ""
echo "✅ Webhook listener stopped"
