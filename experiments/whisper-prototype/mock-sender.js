export function createMockMigakuSender({ readBlobUrl, responseSrt }) {
  const requests = [];
  const send = async (request) => {
    requests.push(request);
    const blob = await readBlobUrl(request.blobUrl);
    if (request.language !== 'zh') throw new Error('Mock only supports the Chinese test case.');
    if (!(blob instanceof Blob) || blob.size === 0) throw new Error('Mock received no audio.');
    return responseSrt;
  };
  return { send, requests };
}
