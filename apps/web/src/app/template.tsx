/** Re-mounts on every navigation, so each page's content settles in once. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="route-in">{children}</div>;
}
