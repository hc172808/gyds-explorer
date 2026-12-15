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
                <Route path="/" element={<Index />} />
                <Route path="/block/:id" element={<BlockDetail />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/blocks" element={<AllBlocks />} />
                <Route path="/tx/:hash" element={<TxDetail />} />
                <Route path="/address/:address" element={<AddressDetail />} />
                <Route path="/programs" element={<Programs />} />
                <Route path="/supply" element={<Supply />} />
                <Route path="/inspector" element={<Inspector />} />
                <Route path="/simd-296" element={<SimD296 />} />
                <Route path="/feature-gates" element={<FeatureGates />} />
                <Route path="/admin" element={<AdminDashboard />} />
                <Route path="/tokens" element={<TokenList />} />
                <Route path="/tokens/:contractAddress" element={<TokenDetail />} />
                <Route path="/token-balances" element={<TokenBalances />} />
                <Route path="/token-balances/:address" element={<TokenBalances />} />
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/swap" element={<Swap />} />
                <Route path="/wallet" element={<MyWallet />} />
                <Route path="/wallet/setup" element={<WalletOnboarding />} />
                <Route path="/about-coins" element={<AboutCoins />} />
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
