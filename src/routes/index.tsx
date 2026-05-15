import { createFileRoute } from "@tanstack/react-router";
import { ClientOnly } from "@tanstack/react-router";
import { ClawMachine } from "@/components/ClawMachine";

export const Route = createFileRoute("/")({
  component: Index,
  head: () => ({
    meta: [
      { title: "Ritual Claw — Arcade on Ritual Testnet" },
      {
        name: "description",
        content:
          "Drop the claw and grab Ritual coins or Siggy plushies. Pay 0.001 RITUAL per play, win up to 0.02 RITUAL on the testnet.",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap",
      },
    ],
  }),
});

function Index() {
  return (
    <ClientOnly fallback={<div className="min-h-screen bg-arcade-bg" />}>
      <ClawMachine />
    </ClientOnly>
  );
}
