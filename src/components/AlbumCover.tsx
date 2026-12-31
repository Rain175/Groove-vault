import { useEffect, useState } from 'react';

const DEFAULT_COVER = '/src/assets/images/default_album_cover_1798712855852.jpg';

interface AlbumCoverProps {
  src?: string;
  alt: string;
  className?: string;
  imgClassName?: string;
}

export function AlbumCover({ src, alt, className = '', imgClassName = '' }: AlbumCoverProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const resolvedSrc = !src || failed ? DEFAULT_COVER : src;

  return (
    <div className={`relative overflow-hidden bg-[#16191E] ${className}`}>
      <img
        src={resolvedSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => {
          if (!failed) setFailed(true);
        }}
        className={`h-full w-full object-cover transition-opacity duration-200 ${imgClassName}`}
      />
    </div>
  );
}
