import nodemailer from 'nodemailer';

function configured() {
  return Boolean(
    (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD)
    || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD)
  );
}

function createTransporter() {
  const gmailUser = process.env.GMAIL_USER;
  return gmailUser
    ? nodemailer.createTransport({ service: 'gmail', auth: { user: gmailUser, pass: process.env.GMAIL_APP_PASSWORD } })
    : nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } });
}

function frontendUrl() {
  const configuredUrl = process.env.FRONTEND_URL
    ?.split(',')
    .map((origin) => origin.trim())
    .find(Boolean);
  return (configuredUrl || 'http://localhost:5173').replace(/\/$/, '');
}

function invitationUrl(token: string) {
  return `${frontendUrl()}/?caretakerInvite=${encodeURIComponent(token)}`;
}

function resetUrl(token: string) {
  return `${frontendUrl()}/?passwordReset=${encodeURIComponent(token)}`;
}

export async function sendPasswordReset(input: { email: string; name: string; token: string }) {
  const url = resetUrl(input.token);
  if (!configured()) return { delivered: false, url };
  const gmailUser = process.env.GMAIL_USER;
  await createTransporter().sendMail({
    from: process.env.EMAIL_FROM || gmailUser, to: input.email, subject: 'Reset your Nyumbara password',
    text: `Hello ${input.name},\n\nReset your Nyumbara password here: ${url}\n\nThis link expires in 1 hour.`,
    html: `<p>Hello ${input.name},</p><p><a href="${url}">Reset your Nyumbara password</a></p><p>This link expires in 1 hour.</p>`
  });
  return { delivered: true, url };
}

export async function sendLoginOtp(input: { email: string; code: string }) {
  if (!configured()) {
    throw new Error('Email delivery is not configured for multi-factor authentication.');
  }
  const gmailUser = process.env.GMAIL_USER;
  await createTransporter().sendMail({
    from: process.env.EMAIL_FROM || gmailUser,
    to: input.email,
    subject: 'Your Nyumbara sign-in code',
    text: `Your Nyumbara sign-in code is ${input.code}.\n\nIt expires in 10 minutes and can only be used once. Do not share this code with anyone.`,
    html: `<p>Your Nyumbara sign-in code is:</p><p><strong>${input.code}</strong></p><p>It expires in 10 minutes and can only be used once. Do not share this code with anyone.</p>`
  });
}

export async function sendCaretakerInvitation(input: { email: string; name: string; token: string }) {
  return sendInvitationEmail({ ...input, inviteType: 'caretaker', subject: 'Set up your Nyumbara caretaker account', heading: 'Your Nyumbara caretaker account is ready.' });
}

export async function sendCoOwnerInvitation(input: { email: string; name: string; token: string }) {
  return sendInvitationEmail({ ...input, inviteType: 'co-owner', subject: 'Set up your Nyumbara co-owner account', heading: 'You have been invited to manage a shared property on Nyumbara.' });
}

export async function sendTenantInvitation(input: { email: string; name: string; token: string }) {
  return sendInvitationEmail({ ...input, inviteType: 'tenant', subject: 'Set up your Nyumbara tenant account', heading: 'Your Nyumbara tenant account is ready.' });
}

async function sendInvitationEmail(input: { email: string; name: string; token: string; inviteType: 'caretaker' | 'tenant' | 'co-owner'; subject: string; heading: string }) {
  const url = `${invitationUrl(input.token)}&inviteType=${input.inviteType}`;
  if (!configured()) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Email delivery is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD, or SMTP_HOST, SMTP_USER and SMTP_PASSWORD.');
    }
    return { delivered: false, url };
  }

  const gmailUser = process.env.GMAIL_USER;
  const transporter = gmailUser
    ? nodemailer.createTransport({
      service: 'gmail',
      auth: { user: gmailUser, pass: process.env.GMAIL_APP_PASSWORD }
    })
    : nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
    });
  await transporter.sendMail({
    from: process.env.EMAIL_FROM || gmailUser,
    to: input.email,
    subject: input.subject,
    text: `Hello ${input.name},\n\n${input.heading} Set your password and complete your profile here:\n${url}\n\nThis link expires in 24 hours and can only be used once.`,
    html: `<p>Hello ${input.name},</p><p>${input.heading}</p><p><a href="${url}">Set your password and complete your profile</a></p><p>This link expires in 24 hours and can only be used once.</p>`
  });
  return { delivered: true, url };
}
