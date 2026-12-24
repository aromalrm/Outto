import { Suspense } from "react";
import { Sidebar } from "@/components/app/sidebar";
import { UserMenu } from "@/components/app/user-menu";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <Sidebar
        footer={
          <Suspense fallback={<div className="h-12" />}>
            <UserMenu />
          </Suspense>
        }
      />
      <main className="min-w-0 flex-1 px-10 py-8">
        <Suspense fallback={<div className="h-10 w-48 bg-fill" />}>{children}</Suspense>
      </main>
    </div>
  );
}
