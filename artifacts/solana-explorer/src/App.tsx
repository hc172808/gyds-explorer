import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NetworkProvider } from "@/contexts/NetworkContext";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import Index from "./pages/Index";
import BlockDetail from "./pages/BlockDetail";
import AllBlocks from "./pages/AllBlocks";
import TxDetail from "./pages/TxDetail";
import AddressDetail from "./pages/AddressDetail";
import Programs from "./pages/Programs";
import Supply from "./pages/Supply";
import Inspector from "./pages/Inspector";
import SimD296 from "./pages/SimD296";
import FeatureGates from "./pages/FeatureGates";
import AdminDashboard from "./pages/AdminDashboard";
import TermsOfService from "./pages/TermsOfService";
import TokenBalances from "./pages/TokenBalances";
import TokenList from "./pages/TokenList";
import TokenDetail from "./pages/TokenDetail";
import WalletOnboarding from "./pages/WalletOnboarding";
import MyWallet from "./pages/MyWallet";
import Swap from "./pages/Swap";
import Dashboard from "./pages/Dashboard";
import AboutCoins from "./pages/AboutCoins";
import SearchPage from "./pages/Search";
import NotFound from "./pages/NotFound";
import FeatureRoute from "@/components/FeatureRoute";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <NetworkProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <div className="min-h-screen flex flex-col">
            <Header />
            <main className="flex-1">
              <Routes>
                <Route path="/" element={<FeatureRoute featureId="block-explorer"><Index /></FeatureRoute>} />
                <Route path="/block/:id" element={<FeatureRoute featureId="block-explorer"><BlockDetail /></FeatureRoute>} />
                <Route path="/search" element={<FeatureRoute featureId="block-explorer"><SearchPage /></FeatureRoute>} />
                <Route path="/blocks" element={<FeatureRoute featureId="block-explorer"><AllBlocks /></FeatureRoute>} />
                <Route path="/tx/:hash" element={<FeatureRoute featureId="block-explorer"><TxDetail /></FeatureRoute>} />
                <Route path="/address/:address" element={<FeatureRoute featureId="block-explorer"><AddressDetail /></FeatureRoute>} />
                <Route path="/programs" element={<FeatureRoute featureId="programs"><Programs /></FeatureRoute>} />
                <Route path="/supply" element={<FeatureRoute featureId="supply"><Supply /></FeatureRoute>} />
                <Route path="/inspector" element={<FeatureRoute featureId="tx-inspector"><Inspector /></FeatureRoute>} />
                <Route path="/simd-296" element={<FeatureRoute featureId="simd-296"><SimD296 /></FeatureRoute>} />
                <Route path="/feature-gates" element={<FeatureGates />} />
                <Route path="/admin" element={<AdminDashboard />} />
                <Route path="/tokens" element={<FeatureRoute featureId="token-explorer"><TokenList /></FeatureRoute>} />
                <Route path="/tokens/:contractAddress" element={<FeatureRoute featureId="token-explorer"><TokenDetail /></FeatureRoute>} />
                <Route path="/token-balances" element={<FeatureRoute featureId="token-explorer"><TokenBalances /></FeatureRoute>} />
                <Route path="/token-balances/:address" element={<FeatureRoute featureId="token-explorer"><TokenBalances /></FeatureRoute>} />
                <Route path="/dashboard" element={<FeatureRoute featureId="dashboard"><Dashboard /></FeatureRoute>} />
                <Route path="/swap" element={<FeatureRoute featureId="swap"><Swap /></FeatureRoute>} />
                <Route path="/wallet" element={<FeatureRoute featureId="wallet"><MyWallet /></FeatureRoute>} />
                <Route path="/wallet/setup" element={<FeatureRoute featureId="wallet"><WalletOnboarding /></FeatureRoute>} />
                <Route path="/about-coins" element={<FeatureRoute featureId="about-coins"><AboutCoins /></FeatureRoute>} />
                <Route path="/terms" element={<TermsOfService />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </main>
            <Footer />
          </div>
        </BrowserRouter>
      </NetworkProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
