import amqp, { ConsumeMessage } from 'amqplib';
import nodemailer from 'nodemailer';

const queueName = 'send-email';
const retryLimit = 3;

type MailMessage = { to: string; subject: string; text: string; html?: string };

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function parseMailMessage(message: ConsumeMessage): MailMessage {
  const value = JSON.parse(message.content.toString()) as Partial<MailMessage>;
  if (typeof value.to !== 'string' || typeof value.subject !== 'string' || typeof value.text !== 'string') {
    throw new Error('invalid mail message');
  }
  return { to: value.to, subject: value.subject, text: value.text, html: value.html };
}

export async function startMailConsumer(setReady: (ready: boolean) => void) {
  const smtpUser = process.env.SMTP_USER;
  const smtpPassword = process.env.SMTP_PASSWORD;
  if (!process.env.SMTP_HOST || !smtpUser || !smtpPassword) {
    throw new Error('SMTP_HOST, SMTP_USER, and SMTP_PASSWORD must be configured');
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: smtpUser, pass: smtpPassword },
  });

  while (true) {
    let connection: Awaited<ReturnType<typeof amqp.connect>> | undefined;
    try {
      connection = await amqp.connect({
        protocol: 'amqp',
        hostname: process.env.RABBITMQ_HOST || process.env.Rabbitmq_Host || 'localhost',
        port: Number(process.env.RABBITMQ_PORT || 5672),
        username: process.env.RABBITMQ_USERNAME || process.env.Rabbitmq_Username || 'admin',
        password: process.env.RABBITMQ_PASSWORD || process.env.Rabbitmq_Password || 'admin123',
      });
      connection.on('error', (error) => console.error('RabbitMQ consumer error:', error));
      const channel = await connection.createChannel();
      await channel.assertQueue(queueName, { durable: true });
      await channel.prefetch(1);
      console.log(`Mail consumer listening on ${queueName}`);
      setReady(true);

      channel.consume(queueName, async (message) => {
        if (!message) return;
        try {
          const mail = parseMailMessage(message);
          await transporter.sendMail({ from: process.env.SMTP_FROM || smtpUser, ...mail });
          channel.ack(message);
        } catch (error) {
          const retries = Number(message.properties.headers?.['x-retry-count'] || 0);
          console.error('Failed to send queued email:', error);
          if (retries < retryLimit) {
            channel.sendToQueue(queueName, message.content, {
              persistent: true,
              headers: { ...message.properties.headers, 'x-retry-count': retries + 1 },
            });
            channel.ack(message);
          } else {
            channel.nack(message, false, false);
          }
        }
      });

      await new Promise<void>((resolve, reject) => {
        connection!.once('close', resolve);
        connection!.once('error', reject);
      });
    } catch (error) {
      console.error('Mail consumer connection failed:', error);
    } finally {
      setReady(false);
      await connection?.close().catch(() => undefined);
    }
    await delay(5000);
  }
}