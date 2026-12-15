import { Meridio, testnet, type Upload } from "@meridio/core";

const upload: Upload = (url, body, onProgress) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    request.onload = () => resolve(new Response(request.responseText, { status: request.status }));
    request.onerror = () => reject(new TypeError("Upload failed"));
    request.send(body);
  });

export const meridio = new Meridio(import.meta.env.VITE_API_URL ?? "/api", testnet, upload);

export const contractUrl = `https://stellar.expert/explorer/testnet/contract/${testnet.contract}`;
export const dealsUrl = `https://stellar.expert/explorer/testnet/contract/${testnet.deals}`;
export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const accountUrl = (address: string) => `https://stellar.expert/explorer/testnet/contract/${address}`;
