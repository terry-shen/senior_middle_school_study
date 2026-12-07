import { useEffect, useState } from 'react';
import { fetchHomeworkImage } from '../services/homework-api';

interface Props {
  token: string;
  imageId: number;
  alt: string;
  className?: string;
}

export default function HomeworkImage({ token, imageId, alt, className }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);
    fetchHomeworkImage(token, imageId)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, imageId]);

  if (failed) return <div className={`homework-image-fallback ${className || ''}`}>图片不可用</div>;
  if (!url) return <div className={`homework-image-loading ${className || ''}`}>加载中…</div>;
  return <img src={url} alt={alt} className={className} />;
}
