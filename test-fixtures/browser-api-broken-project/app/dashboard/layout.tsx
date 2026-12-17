// Broken: document does not exist on the server.
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  document.title = "Dashboard";
  return <section>{children}</section>;
}
