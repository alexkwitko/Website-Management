# Stripe Email Configuration Guide

Stripe can automatically send emails to your customers for invoices and payment receipts. This guide shows you how to enable and configure Stripe's email notifications.

## Automatic Email Features

Stripe automatically sends emails for:

✅ **Invoice Emails** (for subscriptions)
- When an invoice is created
- When an invoice is finalized
- When an invoice payment succeeds
- When an invoice payment fails
- Upcoming invoice reminders
- Payment receipt after invoice is paid

✅ **Payment Receipts** (for one-time payments)
- Payment confirmation receipt
- Downloadable receipt PDF

✅ **Subscription Notifications**
- Trial ending reminders
- Card expiration notices
- Payment method updates
- Subscription cancellations

## How to Enable Stripe Email Notifications

### Step 1: Configure Stripe Dashboard Settings

1. **Log in to Stripe Dashboard**
   - Go to [https://dashboard.stripe.com](https://dashboard.stripe.com)
   - Navigate to **Settings** → **Billing** → **Subscriptions and emails**

2. **Enable Email Notifications**
   - Under **Email notifications and customer management**, enable:
     - ✅ **Send invoices to customers automatically**
     - ✅ **Send payment receipts to customers automatically**
     - ✅ **Send payment reminders for failed invoices**
     - ✅ **Send trial ending reminders**
     - ✅ **Send card expiration notices**

3. **Configure Invoice Email Settings**
   - **Invoice delivery**: Choose when to send invoices
     - `attempt_collection_automatically` - Send invoice immediately when created
     - `send_invoice` - Send invoice but don't charge automatically
   - **Days until due**: Set payment terms (e.g., 7, 14, 30 days)
   - **Attach PDF**: ✅ Automatically attach invoice PDF to emails

4. **Customize Email Content** (Optional)
   - Go to **Settings** → **Branding**
   - Upload your company logo
   - Customize email colors
   - Add custom footer text
   - Set support email and website URL

### Step 2: Configure Customer Email in Code

When creating customers or subscriptions, ensure the customer has an email:

```typescript
// In billing-checkout-session/index.ts
const customer = await stripe.customers.create({
  email: userData?.email, // ✅ Email is already set
  name: tenant?.name,
  metadata: {
    tenant_id: tenant_id
  }
})
```

**✅ Your code already includes customer email!** The checkout session automatically uses the customer's email.

### Step 3: Verify Email Settings

1. **Test with a real payment**
   - Create a test subscription or one-time payment
   - Complete the checkout process
   - Check the customer's email inbox
   - You should receive:
     - ✅ Invoice email (for subscriptions)
     - ✅ Payment receipt (for one-time payments)
     - ✅ Invoice PDF attached

2. **Check Stripe Dashboard**
   - Go to **Customers** → Select a customer
   - View **Invoices** tab
   - Each invoice should show "Email sent" status
   - Click on an invoice to view email history

## Email Content

### Invoice Emails (Subscriptions)

Stripe automatically sends invoice emails that include:
- Invoice number
- Invoice date and due date
- Line items (plan name, amount, billing period)
- Subtotal, tax (if applicable), total
- Payment status
- **Downloadable PDF invoice** (attached)
- Link to view invoice in Stripe Customer Portal
- Payment instructions

### Payment Receipts (One-Time Payments)

Stripe automatically sends receipt emails that include:
- Payment confirmation
- Amount charged
- Payment date
- Transaction ID
- **Downloadable receipt PDF** (attached)
- Line item description

### Payment Reminders

Stripe can automatically send:
- **Payment reminders** for failed invoices (configurable: 1 day, 3 days, 7 days before due date)
- **Trial ending reminders** (3 days before trial ends)
- **Card expiration notices** (30 days before expiration)

## Customizing Emails

### 1. Customize Branding

Go to **Settings** → **Branding**:

- **Company Logo**: Upload your logo (recommended: 128x128px PNG)
- **Color Scheme**: Set primary and secondary colors
- **Support Email**: Set where customers can reach you
- **Support URL**: Link to your support page
- **Footer Text**: Add custom footer message

### 2. Customize Invoice Template

Go to **Settings** → **Billing** → **Invoice template**:

- Customize invoice layout
- Add custom fields
- Modify line item descriptions
- Add terms and conditions
- Customize payment instructions

### 3. Customize Email Text

For each email type, you can customize:
- Subject line
- Email body
- Footer text
- Support contact information

**Note:** Email customization is available in Stripe Dashboard under **Settings** → **Billing** → **Email templates**.

## Subscription Invoice Emails

For subscriptions, Stripe automatically:

1. **Creates invoice** when billing cycle starts
2. **Sends invoice email** (if enabled in settings)
3. **Attempts payment** automatically
4. **Sends payment receipt** when payment succeeds
5. **Sends reminder emails** if payment fails

All of this happens automatically - no code changes needed!

## One-Time Payment Receipts

For one-time payments via Checkout:

1. **Customer completes payment**
2. **Stripe automatically sends receipt email** (enabled by default)
3. **Receipt includes PDF** download link
4. **Customer can view receipt** in their email or Stripe Customer Portal

## Disabling Automatic Emails (Not Recommended)

If you want to handle emails yourself:

1. Go to **Settings** → **Billing** → **Subscriptions and emails**
2. Disable automatic email notifications
3. Use Stripe webhooks to detect invoice/payment events
4. Send custom emails via your own email service

**⚠️ Warning:** Disabling Stripe emails means you must handle all email notifications yourself.

## Testing Emails

### Test Mode

1. Use Stripe test mode: `https://dashboard.stripe.com/test`
2. Create a test customer with your email
3. Create a test subscription or payment
4. Check your email inbox for test emails

### Live Mode

1. Use Stripe live mode: `https://dashboard.stripe.com`
2. Ensure email notifications are enabled
3. Complete a real payment
4. Verify emails are received

## Troubleshooting

### Emails Not Being Sent

**Check:**
1. ✅ Email notifications enabled in Stripe Dashboard
2. ✅ Customer has valid email address
3. ✅ Email not in spam folder
4. ✅ Check Stripe email delivery logs (Dashboard → Customers → Select customer → Emails tab)

### Customer Not Receiving Emails

**Possible reasons:**
- Email address is invalid or typo
- Email is in spam/junk folder
- Customer has unsubscribed (check subscription status)
- Email notifications disabled in Stripe settings

### Customizing Email Timing

Stripe's automatic email timing cannot be customized via API. You can only:
- Enable/disable email types in Dashboard
- Customize email content and branding
- Set payment terms (days until due)

For custom timing, you'll need to:
1. Disable Stripe emails
2. Listen to webhooks (`invoice.created`, `invoice.payment_succeeded`)
3. Send custom emails with your own timing

## Summary

✅ **Stripe automatically sends emails** for invoices and payments  
✅ **No code changes needed** - configure in Stripe Dashboard  
✅ **Emails include PDF attachments** (invoices and receipts)  
✅ **Fully customizable** branding and content  
✅ **Works for both subscriptions and one-time payments**  

**Your system is already set up!** Just enable email notifications in Stripe Dashboard and Stripe will handle everything automatically.
