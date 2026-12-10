import amqp, { ConfirmChannel } from 'amqplib';

const queueName = 'send-email';
let channelPromise: Promise<ConfirmChannel> | undefined;

async function getChannel(): Promise<ConfirmChannel> {
  if (!channelPromise) {
    channelPromise = (async () => {
      const connection = await amqp.connect({
        protocol: 'amqp',
        hostname: process.env.RABBITMQ_HOST || process.env.Rabbitmq_Host || 'localhost',
        port: Number(process.env.RABBITMQ_PORT || 5672),
        username: process.env.RABBITMQ_USERNAME || process.env.Rabbitmq_Username || 'admin',
        password: process.env.RABBITMQ_PASSWORD || process.env.Rabbitmq_Password || 'admin123',
      });
      connection.on('close', () => { channelPromise = undefined; });
      connection.on('error', (error) => console.error('RabbitMQ publisher error:', error));

      const channel = await connection.createConfirmChannel();
      channel.on('close', () => { channelPromise = undefined; });
      await channel.assertQueue(queueName, { durable: true });
      return channel;
    })().catch((error) => {
      channelPromise = undefined;
      throw error;
    });
  }
  return channelPromise;
}

export async function publishMail(message: { to: string; subject: string; text: string; html: string }) {
  const channel = await getChannel();
  await new Promise<void>((resolve, reject) => {
    channel.sendToQueue(queueName, Buffer.from(JSON.stringify(message)), { persistent: true }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}