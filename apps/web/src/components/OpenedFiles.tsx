import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { size } from "../lib/words.ts";

/** Only types a browser shows safely. Anything else, such as a web page, is offered as a download. */
const PICTURES = /^image\/(png|jpeg|gif|webp|avif)$/;
const VIDEOS = /^video\/(mp4|webm|quicktime)$/;
const SOUNDS = /^audio\/(mpeg|mp4|ogg|wav|webm|aac|x-m4a)$/;

function OpenedFile({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  if (!url) return null;
  return (
    <li>
      {PICTURES.test(file.type) && <img src={url} alt={file.name} />}
      {VIDEOS.test(file.type) && <video src={url} controls playsInline />}
      {SOUNDS.test(file.type) && <audio src={url} controls />}
      <div className="what">
        <strong>{file.name}</strong>
        <span>{size(file.size)}</span>
        <a className="button small" href={url} download={file.name} aria-label={`Save ${file.name}`}><Download size={16} />Save</a>
      </div>
    </li>
  );
}

export function OpenedFiles({ files }: { files: File[] }) {
  const canShare = navigator.canShare?.({ files }) ?? false;
  return (
    <>
      <ul className="files">{files.map((file, i) => <OpenedFile key={`${i}-${file.name}`} file={file} />)}</ul>
      {canShare && (
        <div className="actions">
          <button type="button" className="button quiet" onClick={() => navigator.share({ files }).catch(() => undefined)}>
            Open in another app
          </button>
        </div>
      )}
    </>
  );
}
