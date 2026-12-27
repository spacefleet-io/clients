// The apps' real icons (`./assets/*.png`) and mascots (`./assets/*.webp`), bundled by Vite in each app's window as a URL.
declare module "*.png" {
  const src: string;
  export default src;
}
declare module "*.webp" {
  const src: string;
  export default src;
}
