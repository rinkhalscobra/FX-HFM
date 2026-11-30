import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { getSiteMetadata, siteBrand } from '../constants/siteMetadata';

function setMeta(attribute: 'name' | 'property', key: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }
  element.content = content;
}

export default function SiteMetadata({ workspaceMode, passwordSetup = false }: { workspaceMode?: string; passwordSetup?: boolean }) {
  const { pathname } = useLocation();
  const { title, description, robots, canonicalPath } = getSiteMetadata(pathname, workspaceMode, passwordSetup);

  useEffect(() => {
    document.title = title;
    const image = new URL(siteBrand.image, window.location.origin).href;
    for (const [name, content] of Object.entries({
      'application-name': siteBrand.name,
      author: siteBrand.name,
      'apple-mobile-web-app-title': siteBrand.name,
      'theme-color': siteBrand.themeColor,
      description, robots,
      'twitter:card': 'summary',
      'twitter:title': title,
      'twitter:description': description,
      'twitter:image': image,
      'twitter:image:alt': siteBrand.imageAlt,
    })) setMeta('name', name, content);
    for (const [property, content] of Object.entries({
      'og:type': 'website',
      'og:site_name': siteBrand.name,
      'og:title': title,
      'og:description': description,
      'og:locale': 'en_US',
      'og:image': image,
      'og:image:type': 'image/png',
      'og:image:width': '512',
      'og:image:height': '512',
      'og:image:alt': siteBrand.imageAlt,
    })) setMeta('property', property, content);

    if (canonicalPath) {
      const url = new URL(canonicalPath, window.location.origin).href;
      let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.rel = 'canonical';
        document.head.appendChild(canonical);
      }
      canonical.href = url;
      setMeta('property', 'og:url', url);
    } else {
      document.head.querySelector('link[rel="canonical"]')?.remove();
      document.head.querySelector('meta[property="og:url"]')?.remove();
    }
  }, [title, description, robots, canonicalPath]);

  return null;
}
