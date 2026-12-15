import "@fontsource-variable/schibsted-grotesk";
import "./styles.css";
import { type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Link, Route, Switch } from "wouter";
import { FolderView } from "./components/FolderView.tsx";
import { Shell } from "./components/Shell.tsx";
import { buttonClass } from "./components/ui.tsx";
import { AppProvider, drive } from "./lib/app.tsx";
import { Access } from "./pages/Access.tsx";
import { BuyPage } from "./pages/BuyPage.tsx";
import { Landing } from "./pages/Landing.tsx";
import { LinkPage } from "./pages/LinkPage.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Shared } from "./pages/Shared.tsx";
import { Start } from "./pages/Start.tsx";
import { Teams } from "./pages/Teams.tsx";

const Home = () => <FolderView id={drive.home} />;

function Lost(): ReactNode {
  return <main className="grid min-h-dvh place-content-center gap-5 text-center"><h1 className="text-3xl font-bold tracking-tight">There’s nothing at this address</h1><Link href="/drive" className={buttonClass("primary")}>Go to my drive</Link></main>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider>
      <Switch>
        <Route path="/" component={Landing} />
        <Route path="/start" component={Start} />
        <Route path="/l" component={LinkPage} />
        <Route path="/buy/:id">{(params) => <BuyPage key={params.id} params={params} />}</Route>
        <Route path="/drive"><Shell><Home /></Shell></Route>
        <Route path="/drive/:id">{({ id }) => <Shell><FolderView key={id} id={id} /></Shell>}</Route>
        <Route path="/shared"><Shell><Shared /></Shell></Route>
        <Route path="/teams"><Shell><Teams /></Shell></Route>
        <Route path="/access"><Shell><Access /></Shell></Route>
        <Route path="/settings"><Shell><Settings /></Shell></Route>
        <Route component={Lost} />
      </Switch>
    </AppProvider>
  </StrictMode>,
);
