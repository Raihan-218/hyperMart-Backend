import net from 'node:net';

const decodeQuotedPrintable = (text) => Buffer.from(
    text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
    'latin1'
).toString('utf8');

const parseMail = (raw) => {
    const split = raw.indexOf('\r\n\r\n');
    const head = raw.slice(0, split);
    const body = raw.slice(split + 4);
    const header = (name) => head.match(new RegExp(`^${name}: (.*(?:\\r\\n .*)*)`, 'mi'))?.[1].trim();
    const isBase64 = /^content-transfer-encoding: base64/mi.test(head);
    return {
        to: header('To'),
        subject: header('Subject'),
        html: isBase64 ? Buffer.from(body, 'base64').toString('utf8') : decodeQuotedPrintable(body)
    };
};

// A tiny SMTP server that keeps every message instead of delivering it.
export const startMailServer = async () => {
    const mails = [];
    const server = net.createServer((socket) => {
        let buffer = '';
        let readingMessage = false;
        socket.on('error', () => {});
        socket.write('220 test\r\n');
        socket.on('data', (chunk) => {
            buffer += chunk.toString('latin1');
            for (;;) {
                const end = readingMessage ? '\r\n.\r\n' : '\r\n';
                const index = buffer.indexOf(end);
                if (index < 0) return;
                const text = buffer.slice(0, index);
                buffer = buffer.slice(index + end.length);

                if (readingMessage) {
                    mails.push(parseMail(text));
                    readingMessage = false;
                    socket.write('250 OK\r\n');
                } else if (/^EHLO/i.test(text)) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
                else if (/^AUTH/i.test(text)) socket.write('235 OK\r\n');
                else if (/^DATA/i.test(text)) {
                    readingMessage = true;
                    socket.write('354 Go ahead\r\n');
                } else if (/^QUIT/i.test(text)) socket.end('221 Bye\r\n');
                else socket.write('250 OK\r\n');
            }
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { mails, port: server.address().port, close: () => server.close() };
};
