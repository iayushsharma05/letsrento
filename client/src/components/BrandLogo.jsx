import "./BrandLogo.css";

export default function BrandLogo({ className = "" }) {
  return (
    <picture className={`brand-logo ${className}`}>
      <source type="image/svg+xml" srcSet="/LetsRento.svg" />
      <img src="/LetsRento.png" alt="LetsRento" width="530" height="129" />
    </picture>
  );
}
