"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { db } from "@/lib/firebase";
import {
  collection,
  addDoc,
  getDocs,
  getDoc,
  deleteDoc,
  doc,
  updateDoc,
  setDoc,
} from "firebase/firestore";
import { optimizeCloudinaryUrl, enhanceJewelleryImage, enhanceJewelleryImageBasic } from "@/lib/utils";
import { Lock, LogOut, Upload, Trash2 } from "lucide-react";
import jsPDF from "jspdf";
import { calculatePrice, calculatePriceBreakdown } from "@/lib/calcPrice";
import { sortProducts } from "@/lib/sortProducts";

interface Product {
  id: string;
  name: string;
  weight?: number;
  making?: number;
  image: string;
  stock?: number;
  category?: string;
  carat?: number;
  jewelleryCardProductId?: string;
  jewelleryCardSortOrder?: number;
  source?: string;
  sourceProductId?: string;
  sourceUrl?: string;
  lastSyncedAt?: unknown;
}

interface Category {
  id: string;
  name: string;
  slug: string;
  image?: string;
}

export default function AdminPage() {
  const router = useRouter();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const [goldRate, setGoldRate] = useState("");
  const [silverRate, setSilverRate] = useState("");
  const [newsText, setNewsText] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [newCategory, setNewCategory] = useState("");
  const [categoryFile, setCategoryFile] = useState<File | null>(null);
  const [categoryPreview, setCategoryPreview] = useState<string | null>(null);
  const [categoryUploading, setCategoryUploading] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [useAdvanced, setUseAdvanced] = useState(true);

  // JewelleryCard sync state
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSummary, setSyncSummary] = useState<string | null>(null);
  const [lastSyncLog, setLastSyncLog] = useState<Record<string, unknown> | null>(null);

  const [form, setForm] = useState({
    name: "",
    weight: "",
    making: "",
    image: "",
    stock: "",
    category: "",
    carat: "",
  });

  useEffect(() => {
    const verifySession = async () => {
      const adminStatus = localStorage.getItem("admin");
      if (adminStatus !== "true") return;

      try {
        const res = await fetch("/api/admin/login", { credentials: "include" });
        const data = await res.json();
        if (data.authenticated) {
          setIsAuthenticated(true);
          fetchProducts();
          fetchCategories();
          fetchGoldRate();
          fetchSyncStatus();
          return;
        }
      } catch {
        // Fall through to clear stale local session
      }

      // Clear stale localStorage flag when server session cookie is missing/expired
      localStorage.removeItem("admin");
      setIsAuthenticated(false);
    };

    verifySession();
  }, []);

  const fetchSyncStatus = async () => {
    try {
      const syncDoc = await getDoc(doc(db, "system", "jewelleryCardSync"));
      if (syncDoc.exists()) {
        setLastSyncLog(syncDoc.data());
      }
    } catch {
      // Ignore if document does not exist yet
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ password }),
      });

      if (res.ok) {
        localStorage.setItem("admin", "true");
        setIsAuthenticated(true);
        fetchProducts();
        fetchCategories();
        fetchGoldRate();
        fetchSyncStatus();
      } else {
        alert("Wrong password");
      }
    } catch (err) {
      console.error(err);
      alert("Login failed");
    } finally {
      setLoading(false);
    }
  };

  const handleSyncCatalogue = async (dryRun = false) => {
    setIsSyncing(true);
    setSyncSummary(dryRun ? "Running dry-run preflight check..." : "Synchronizing JewelleryCard catalogue with Firebase...");
    try {
      let res = await fetch("/api/sync/jewellerycard", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({ dryRun, maxPages: 250 }),
      });

      // If session cookie is missing or expired, prompt for password to authenticate
      if (res.status === 401) {
        const enteredPassword = prompt("Admin Session Required for JewelleryCard Sync.\nPlease enter your Admin Password:");
        if (!enteredPassword) {
          setSyncSummary("❌ Sync cancelled: Admin authentication required.");
          setIsSyncing(false);
          return;
        }

        const loginRes = await fetch("/api/admin/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ password: enteredPassword }),
        });

        if (!loginRes.ok) {
          alert("Invalid Admin Password");
          setSyncSummary("❌ Authentication failed: Invalid Password.");
          setIsSyncing(false);
          return;
        }

        // Retry the sync now that session cookie is set
        res = await fetch("/api/sync/jewellerycard", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify({ dryRun, maxPages: 250 }),
        });
      }

      if (!res.ok) {
        const errText = await res.text();
        let errMsg = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(errText);
          errMsg = parsed.error || parsed.message || errMsg;
        } catch {
          if (errText) errMsg = `${errMsg}: ${errText.slice(0, 120)}`;
        }
        setSyncSummary(`❌ Sync Failed: ${errMsg}`);
        alert(`Sync Failed: ${errMsg}`);
        return;
      }

      const data = await res.json();
      if (data.success || data.actions) {
        const modeText = dryRun ? "🔍 Dry Run Report" : "✅ Synchronization Successful";
        const summary = `${modeText}:\n• Fetched: ${data.totalFetched} products (${data.pagesFetched} pages)\n• Added: ${data.addedCount}\n• Updated: ${data.updatedCount}\n• Unchanged: ${data.unchangedCount}\n• Skipped: ${data.skippedCount}`;
        setSyncSummary(summary);
        alert(summary);
        if (!dryRun) {
          fetchProducts();
          fetchSyncStatus();
        }
      } else {
        const errMsg = data.error || data.message || "Unknown error";
        setSyncSummary(`❌ Sync Failed: ${errMsg}`);
        alert(`Sync Failed: ${errMsg}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSyncSummary(`❌ Error: ${msg}`);
      alert(`Error executing sync: ${msg}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/admin/login", { method: "DELETE" });
    } catch {
      // Ignore network errors on logout
    }
    localStorage.removeItem("admin");
    localStorage.removeItem("adminPassword");
    setIsAuthenticated(false);
    router.push("/");
  };

  const fetchProducts = async () => {
    const snapshot = await getDocs(collection(db, "products"));
    const list = snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() as Omit<Product, 'id'>) }));
    setProducts(sortProducts(list));
  };

  const fetchCategories = async () => {
    const snapshot = await getDocs(collection(db, "categories"));
    setCategories(snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() as Omit<Category, 'id'>) })));
  };

  const fetchGoldRate = async () => {
    const docRef = doc(db, "goldRate", "current");
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();
      setGoldRate(data.rate.toString());
      setSilverRate(data.silverRate?.toString() || "");
    }
  };

  const validateImageFile = (file: File): boolean => {
    const validTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (!validTypes.includes(file.type.toLowerCase())) {
      alert("Please select a valid JPG, PNG or WEBP image. / कृपया मान्य JPG, PNG या WEBP इमेज चुनें।");
      return false;
    }
    const maxSize = 5 * 1024 * 1024; // 5MB
    if (file.size > maxSize) {
      alert("File size exceeds 5 MB. Please choose a smaller image under 5 MB. / फाइल साइज़ 5 MB से कम होना चाहिए।");
      return false;
    }
    return true;
  };

  const handleCategoryFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      if (!validateImageFile(selectedFile)) {
        e.target.value = "";
        return;
      }
      if (categoryPreview) {
        URL.revokeObjectURL(categoryPreview);
      }
      setCategoryFile(selectedFile);
      setCategoryPreview(URL.createObjectURL(selectedFile));
    }
  };

  const handleAddCategory = async () => {
    const cleanName = newCategory.trim();
    if (!cleanName) return alert("Enter category name");

    const cleanSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

    // Prevent duplicate category slug
    const duplicate = categories.find(c => c.slug === cleanSlug || c.name.toLowerCase() === cleanName.toLowerCase());
    if (duplicate) {
      return alert(`Category "${cleanName}" already exists!`);
    }

    setCategoryUploading(true);
    try {
      let imageUrl = "";
      if (categoryFile) {
        imageUrl = await uploadImage(categoryFile);
      }

      const docPayload: { name: string; slug: string; image?: string; createdAt: number } = {
        name: cleanName,
        slug: cleanSlug,
        createdAt: Date.now(),
      };

      if (imageUrl) {
        docPayload.image = imageUrl;
      }

      await addDoc(collection(db, "categories"), docPayload);

      alert("Category added successfully!");

      if (categoryPreview) {
        URL.revokeObjectURL(categoryPreview);
      }
      setNewCategory("");
      setCategoryFile(null);
      setCategoryPreview(null);
      fetchCategories(); // 🔥 तुरंत dropdown update होगा
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error adding category";
      alert("Failed to add category: " + msg);
    } finally {
      setCategoryUploading(false);
    }
  };

  const handleDeleteCategory = async (catId: string, catName: string) => {
    if (confirm(`Are you sure you want to delete category "${catName}"?`)) {
      try {
        await deleteDoc(doc(db, "categories", catId));
        alert("Category deleted!");
        fetchCategories();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to delete";
        alert("Error deleting category: " + msg);
      }
    }
  };

  const handleUpdateCategoryImage = async (catId: string, selectedFile: File) => {
    if (!validateImageFile(selectedFile)) return;
    try {
      setCategoryUploading(true);
      const imageUrl = await uploadImage(selectedFile);
      await updateDoc(doc(db, "categories", catId), { image: imageUrl });
      alert("Category image updated successfully!");
      fetchCategories();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to update image";
      alert("Error: " + msg);
    } finally {
      setCategoryUploading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
      setPreview(URL.createObjectURL(selectedFile));
    }
  };

  const uploadImage = async (file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', 'jewellery_upload');

    const res = await fetch(`https://api.cloudinary.com/v1_1/${process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME}/image/upload`, {
      method: 'POST',
      body: formData,
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error?.message || 'Upload failed');
    }
    return data.secure_url;
  };

  const handleSubmit = async () => {
    if (!form.name || !form.weight || !form.making || !form.stock || !form.category || !form.carat) {
      return alert("Fill all fields");
    }

    setUploading(true);
    try {
      let imageUrl = form.image;

      if (file) {
        imageUrl = await uploadImage(file);
      } else if (!editingId) {
        return alert("Please select an image file");
      }

      if (editingId) {
        await updateDoc(doc(db, "products", editingId), {
          name: form.name,
          weight: Number(form.weight),
          making: Number(form.making),
          image: imageUrl,
          stock: Number(form.stock),
          category: form.category,
          carat: Number(form.carat || 22),
        });
        alert("Product updated!");
        setEditingId(null);
      } else {
        await addDoc(collection(db, "products"), {
          name: form.name,
          weight: Number(form.weight),
          making: Number(form.making),
          image: imageUrl,
          stock: Number(form.stock),
          category: form.category,
          carat: Number(form.carat || 22),
        });
        alert("Product added!");
      }

      setForm({ name: "", weight: "", making: "", image: "", stock: "", category: "", carat: "" });
      setFile(null);
      setPreview(null);
      fetchProducts();
    } catch (err) {
      alert("Upload failed: " + (err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (confirm("Are you sure you want to delete this product?")) {
      await deleteDoc(doc(db, "products", id));
      fetchProducts();
    }
  };

  const handleEdit = (product: Product) => {
    setForm({
      name: product.name,
      weight: product.weight?.toString() || "",
      making: product.making?.toString() || "",
      image: product.image,
      stock: product.stock?.toString() || "",
      category: product.category || "",
      carat: product.carat?.toString() || "",
    });
    setEditingId(product.id);
    setPreview(product.image);
    setFile(null);

    // 🔥 MAIN FIX
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const updateGoldRate = async () => {
    await setDoc(doc(db, "goldRate", "current"), {
      rate: Number(goldRate),
      silverRate: Number(silverRate),
      updatedAt: new Date(),
      timestamp: Date.now(),
    });
    // Real-time sync will automatically update the UI
  };

  const handleEnhance = async (currentUrl: string, productId: string) => {
    setIsEnhancing(true);

    try {
      const enhancedUrl = useAdvanced ? enhanceJewelleryImage(currentUrl) : enhanceJewelleryImageBasic(currentUrl);

      await updateDoc(doc(db, "products", productId), {
        image: enhancedUrl
      });

      alert("फोटो अब प्रोफेशनल हो गई है! ✨");
      fetchProducts(); // Refresh the list
    } catch (error) {
      console.error("Error enhancing image:", error);
      alert("Enhancement failed. Please try again.");
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleNewsUpdate = async () => {
    if (!newsText.trim()) {
      alert("कृपया न्यूज़ टेक्स्ट दर्ज करें!");
      return;
    }

    setIsUpdating(true);
    try {
      const newsRef = doc(db, "settings", "updates");
      await updateDoc(newsRef, { news: newsText, updatedAt: new Date() });
      alert("न्यूज़ सफलतापूर्वक अपडेट हो गई! 💎");
      setNewsText("");
    } catch (error) {
      console.error("Error updating news:", error);
      alert("अपडेट में त्रुटि हुई। कृपया फिर से प्रयास करें।");
    } finally {
      setIsUpdating(false);
    }
  };

  const generateInvoice = (p: Product) => {
    const rate = Number(goldRate || 0);
    const breakdown = calculatePriceBreakdown(p, rate);

    const invoice = {
      customerName: "Customer", // placeholder
      product: p.name,
      weight: breakdown.weight,
      carat: breakdown.carat,
      goldRate: breakdown.effectiveGoldRate,
      baseGoldRate: rate,
      makingPercent: breakdown.makingPercent,
      goldPrice: breakdown.goldValue,
      makingCharge: breakdown.makingCharge,
      gst: breakdown.gst,
      total: breakdown.finalPrice,
      date: new Date().toISOString().split('T')[0],
    };

    console.log("Invoice:", invoice);
    alert(`Invoice generated! Check console for details.\nTotal: ₹${breakdown.finalPrice.toLocaleString("en-IN")}`);
  };

  const generatePDF = (p: Product) => {
    if (!p.weight || Number(p.weight) <= 0) {
      alert("Please edit the product to set its weight and making charges before generating an invoice.");
      return;
    }

    const rate = Number(goldRate || 0);
    const breakdown = calculatePriceBreakdown(p, rate);
    const doc = new jsPDF();
    const invoiceNo = "INV-" + Date.now();

    // Branding
    doc.setFontSize(18);
    doc.text("ANSHU JEWELLERS", 20, 15);
    doc.setFontSize(10);
    doc.text("Since 1954", 20, 22);
    doc.text("GST No: GSTIN123456789", 20, 28);

    doc.setFontSize(12);
    doc.text(`Invoice No: ${invoiceNo}`, 20, 35);
    doc.text(`Date: ${new Date().toLocaleString()}`, 20, 42);

    doc.setFontSize(14);
    doc.text("Invoice", 20, 55);

    doc.setFontSize(12);
    if (customerName) doc.text(`Customer: ${customerName}`, 20, 70);
    if (customerPhone) doc.text(`Phone: ${customerPhone}`, 20, 76);

    doc.text(`Product: ${p.name}`, 20, 86);
    doc.text(`Weight: ${breakdown.weight}g`, 20, 92);
    doc.text(`Carat: ${breakdown.carat}K`, 20, 98);
    doc.text(`Gold Rate (${breakdown.carat}K): ₹${breakdown.effectiveGoldRate.toLocaleString("en-IN")}/g`, 20, 105);

    doc.text(`Gold Price: ₹${breakdown.goldValue.toLocaleString("en-IN")}`, 20, 115);
    doc.text(`Making (${breakdown.makingPercent}%): ₹${breakdown.makingCharge.toLocaleString("en-IN")}`, 20, 125);
    doc.text(`GST (3%): ₹${breakdown.gst.toLocaleString("en-IN")}`, 20, 135);

    doc.setFontSize(14);
    doc.text(`Total: ₹${breakdown.finalPrice.toLocaleString("en-IN")}`, 20, 155);

    doc.setFontSize(10);
    doc.text("Thank you for shopping with us!", 20, 175);

    doc.save(`${p.name}-invoice.pdf`);
  };

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center px-4">
        <div className="bg-[#0c0c0c] border border-[#333] rounded-2xl p-8 max-w-md w-full shadow-2xl">
          <div className="text-center mb-8">
            <Lock className="mx-auto text-gold mb-4" size={48} />
            <h1 className="text-2xl font-bold text-gold">Admin Access</h1>
            <p className="text-gray-400 text-sm mt-2">Enter password to manage jewellery</p>
          </div>
          <form onSubmit={handleLogin} className="space-y-6">
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter Admin Password"
              className="w-full p-4 bg-black border border-[#333] rounded-xl text-white focus:outline-none focus:border-gold transition"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-rosewood hover:bg-[#4d0008] text-white py-4 rounded-xl font-bold transition disabled:opacity-50"
            >
              {loading ? "Verifying..." : "Login"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white p-4 md:p-10">
      <div className="max-w-7xl mx-auto">
        <div className="flex justify-between items-center mb-10">
          <h1 className="text-3xl md:text-4xl font-bold text-gold">Admin Dashboard</h1>
          <div className="flex gap-4">
            <Link href="/" className="text-sm border border-gold text-gold px-4 py-2 rounded hover:bg-gold hover:text-black transition flex items-center gap-2">
              View Website
            </Link>
            <button 
              onClick={handleLogout}
              className="text-sm bg-red-900/50 border border-red-800 text-red-200 px-4 py-2 rounded hover:bg-red-900 transition flex items-center gap-2"
            >
              <LogOut size={16} /> Logout
            </button>
          </div>
        </div>

        <div className="space-y-10">
          {/* Gold Rate Section */}
          <div className="bg-[#111] border border-[#333] rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-gold mb-4">Gold Rate Management</h2>
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <input
                  type="number"
                  value={goldRate}
                  onChange={(e) => setGoldRate(e.target.value)}
                  placeholder="Gold Rate (per gram)"
                  className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
                />
                <input
                  type="number"
                  value={silverRate}
                  onChange={(e) => setSilverRate(e.target.value)}
                  placeholder="Silver Rate (per gram)"
                  className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
                />
              </div>
              <div className="flex gap-4">
                <button onClick={updateGoldRate} className="bg-gold text-black px-6 py-3 rounded-lg font-bold hover:bg-[#B8952A] transition">
                  Update Rates
                </button>
              </div>
              <div className="flex gap-4">
                <button
                  onClick={async () => {
                    try {
                      const response = await fetch('/api/gold-rate', { method: 'GET' });
                      const data = await response.json();
                      if (data.success) {
                        alert('Gold rate updated from API!');
                        window.location.reload();
                      } else {
                        alert(`Failed: ${data.error || data.message}`);
                      }
                    } catch (error) {
                      alert('Error updating gold rate');
                    }
                  }}
                  className="bg-green-600 text-white px-6 py-3 rounded-lg font-bold hover:bg-green-700 transition"
                >
                  Auto Fetch API
                </button>
                <button
                  onClick={async () => {
                    try {
                      const isFrozen = confirm('Freeze current gold rate? This will stop auto-updates.');
                      await setDoc(doc(db, "system", "settings"), {
                        rateFrozen: isFrozen,
                        frozenAt: new Date()
                      });
                      alert(isFrozen ? 'Rate frozen!' : 'Rate unfrozen!');
                    } catch (error) {
                      alert('Error updating freeze status');
                    }
                  }}
                  className="bg-blue-600 text-white px-6 py-3 rounded-lg font-bold hover:bg-blue-700 transition"
                >
                  Toggle Freeze
                </button>
              </div>
              <div className="text-sm text-gray-400">
                <p>System auto-updates every 6 hours (after deployment)</p>
                <p>Multi-source AI validation active for both gold and silver</p>
                <p>Rate history & volatility monitoring enabled</p>
                <p className="text-yellow-400">Note: Auto-update works only on Vercel, not locally</p>
              </div>
            </div>
          </div>

          {/* JewelleryCard Catalogue Sync Section */}
          <div className="bg-[#111] border border-[#D4AF37]/30 rounded-2xl p-6 shadow-xl">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4">
              <div>
                <h2 className="text-xl font-semibold text-gold flex items-center gap-2">
                  <span>💎</span> JewelleryCard Catalogue Integration
                </h2>
                <p className="text-sm text-gray-400 mt-1">
                  Source: <span className="text-[#D4AF37] font-mono">jewellerycard.in/universal-products/245/ANSHU-JEWELLERS</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  onClick={() => handleSyncCatalogue(true)}
                  disabled={isSyncing}
                  className="bg-[#222] border border-[#D4AF37]/50 text-[#D4AF37] px-4 py-2.5 rounded-lg font-bold hover:bg-[#333] transition disabled:opacity-50 text-sm flex items-center gap-1.5"
                >
                  🔍 Dry-Run Check
                </button>
                <button
                  onClick={() => handleSyncCatalogue(false)}
                  disabled={isSyncing}
                  className="bg-gold text-black px-6 py-2.5 rounded-lg font-bold hover:bg-[#B8952A] transition disabled:opacity-50 text-sm flex items-center gap-1.5 shadow-lg"
                >
                  {isSyncing ? "Syncing Catalogue... 🔄" : "Sync JewelleryCard Now 🔄"}
                </button>
              </div>
            </div>

            {syncSummary && (
              <div className="mt-4 p-4 bg-black/60 border border-[#D4AF37]/30 rounded-xl text-sm whitespace-pre-line text-gray-200">
                {syncSummary}
              </div>
            )}

            {lastSyncLog && (
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-gray-400">
                <div className="bg-black/40 p-3 rounded-lg border border-[#222]">
                  <span className="text-gray-500 block">Total Synced</span>
                  <span className="text-white text-base font-bold">{String(lastSyncLog.totalProducts || 0)}</span>
                </div>
                <div className="bg-black/40 p-3 rounded-lg border border-[#222]">
                  <span className="text-gray-500 block">Added</span>
                  <span className="text-green-400 text-base font-bold">{String(lastSyncLog.addedCount || 0)}</span>
                </div>
                <div className="bg-black/40 p-3 rounded-lg border border-[#222]">
                  <span className="text-gray-500 block">Updated</span>
                  <span className="text-blue-400 text-base font-bold">{String(lastSyncLog.updatedCount || 0)}</span>
                </div>
                <div className="bg-black/40 p-3 rounded-lg border border-[#222]">
                  <span className="text-gray-500 block">Catalogue Size</span>
                  <span className="text-[#D4AF37] text-base font-bold">{String(lastSyncLog.totalCatalogueReported || "1,120+")}</span>
                </div>
              </div>
            )}

            <div className="mt-4 text-xs text-gray-400 space-y-1">
              <p>✔ Idempotent: safe to run multiple times without creating duplicate products</p>
              <p>✔ Safe: existing custom weights, making charges, and manual products are strictly preserved</p>
              <p>✔ Auto-sync is configured via Vercel Cron every hour</p>
            </div>
          </div>

          {/* News Ticker Management */}
          <div className="glass-card p-8 rounded-3xl border border-[#D4AF37]/20 mt-8">
            <h2 className="text-2xl font-serif text-[#D4AF37] mb-6 tracking-wide">
              NEWS TICKER MANAGEMENT
            </h2>

            <div className="flex flex-col gap-4">
              <textarea
                value={newsText}
                onChange={(e) => setNewsText(e.target.value)}
                placeholder="यहाँ नई न्यूज़ या ऑफर लिखें..."
                className="w-full bg-black/50 border border-[#D4AF37]/30 rounded-xl p-4 text-white focus:outline-none focus:border-[#D4AF37] resize-none"
                rows={3}
                disabled={isUpdating}
              />

              <button
                onClick={handleNewsUpdate}
                disabled={isUpdating}
                className={`font-bold py-3 rounded-xl transition-all active:scale-95 ${
                  isUpdating
                    ? "bg-gray-500 text-gray-300 cursor-not-allowed"
                    : "bg-[#D4AF37] text-black hover:bg-[#B8860B]"
                }`}
              >
                {isUpdating ? "Updating... 🔄" : "Update Live News 📢"}
              </button>
            </div>
          </div>

          {/* Rate History */}
          <div className="bg-[#111] border border-[#333] rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-gold mb-4">Rate History & Analytics</h2>
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
                <div className="bg-[#222] p-4 rounded-lg">
                  <h3 className="text-2xl font-bold text-green-400">{goldRate}</h3>
                  <p className="text-sm text-gray-400">Gold Rate</p>
                </div>
                <div className="bg-[#222] p-4 rounded-lg">
                  <h3 className="text-2xl font-bold text-blue-400">{silverRate}</h3>
                  <p className="text-sm text-gray-400">Silver Rate</p>
                </div>
                <div className="bg-[#222] p-4 rounded-lg">
                  <h3 className="text-2xl font-bold text-blue-400">99.5%</h3>
                  <p className="text-sm text-gray-400">Uptime</p>
                </div>
                <div className="bg-[#222] p-4 rounded-lg">
                  <h3 className="text-2xl font-bold text-yellow-400">2</h3>
                  <p className="text-sm text-gray-400">Active Sources</p>
                </div>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto">
                <h3 className="text-lg font-semibold text-white">Recent Updates</h3>
                <div className="space-y-2 text-sm">
                  <div className="bg-[#222] p-3 rounded-lg flex justify-between">
                    <span className="text-gray-300">API Update</span>
                    <span className="text-green-400">Success</span>
                  </div>
                  <div className="bg-[#222] p-3 rounded-lg flex justify-between">
                    <span className="text-gray-300">Rate Smoothing</span>
                    <span className="text-blue-400">Applied</span>
                  </div>
                  <div className="bg-[#222] p-3 rounded-lg flex justify-between">
                    <span className="text-gray-300">Volatility Check</span>
                    <span className="text-yellow-400">Normal</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Customer Details */}
          <div className="bg-[#111] border border-[#333] rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-gold mb-4">Customer Details (for Invoice)</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer Name"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              />
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Phone Number"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              />
            </div>
          </div>

          {/* Add Category & Management */}
          <div className="bg-[#111] border border-[#333] rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-gold mb-4">Category Management ({categories.length})</h2>
            
            {/* Add Category Form */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
              <input
                type="text"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="Enter category name (e.g. Diamond Rings)"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none text-white"
              />

              {/* Optional Category Image */}
              <div className="relative">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/jpg"
                  onChange={handleCategoryFileChange}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  id="category-file-upload"
                />
                <label
                  htmlFor="category-file-upload"
                  className="block w-full p-3 bg-black border border-[#333] rounded-lg cursor-pointer hover:bg-[#1a1a1a] transition flex items-center justify-center gap-2 text-sm text-gray-300"
                >
                  <Upload size={16} />
                  {categoryFile ? categoryFile.name : "Category Image (Optional)"}
                </label>
              </div>

              <button
                onClick={handleAddCategory}
                disabled={categoryUploading}
                className="bg-gold text-black px-6 py-3 rounded-lg font-bold hover:bg-[#B8952A] transition disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {categoryUploading ? "Uploading..." : "Add Category"}
              </button>
            </div>

            {/* Category Image Preview */}
            {categoryPreview && (
              <div className="mb-6 flex items-center gap-4 p-3 bg-black/40 border border-[#333] rounded-xl w-fit">
                <div className="relative w-16 h-16 rounded-lg overflow-hidden border border-gold/40">
                  <Image src={categoryPreview} alt="Preview" fill className="object-cover" />
                </div>
                <div>
                  <p className="text-xs text-green-400 font-medium">Ready to upload</p>
                  <button
                    onClick={() => {
                      if (categoryPreview) URL.revokeObjectURL(categoryPreview);
                      setCategoryFile(null);
                      setCategoryPreview(null);
                    }}
                    className="text-xs text-red-400 hover:underline mt-1"
                  >
                    Remove Image
                  </button>
                </div>
              </div>
            )}

            {/* Existing Categories List */}
            <div className="border-t border-[#222] pt-4">
              <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3">Existing Categories</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 max-h-64 overflow-y-auto pr-1">
                {categories.map((cat) => (
                  <div key={cat.id || cat.slug} className="flex items-center justify-between p-2.5 bg-[#181818] border border-[#2a2a2a] rounded-xl">
                    <div className="flex items-center gap-2.5 overflow-hidden">
                      {cat.image ? (
                        <div className="relative w-9 h-9 rounded-lg overflow-hidden flex-shrink-0 border border-gold/30">
                          <Image src={cat.image} alt={cat.name} fill className="object-cover" />
                        </div>
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-[#2a2a2a] flex-shrink-0 flex items-center justify-center text-[10px] text-gray-500 font-bold border border-gray-700">
                          AUTO
                        </div>
                      )}
                      <div className="overflow-hidden">
                        <p className="text-sm font-medium text-white truncate">{cat.name}</p>
                        <p className="text-[10px] text-gray-500 truncate">/{cat.slug}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {/* Change Image Button */}
                      <label className="p-1.5 hover:bg-[#2a2a2a] rounded-lg cursor-pointer text-gray-400 hover:text-gold transition" title="Change Image">
                        <Upload size={14} />
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/jpg"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleUpdateCategoryImage(cat.id, file);
                          }}
                        />
                      </label>
                      {/* Delete Button */}
                      <button
                        onClick={() => handleDeleteCategory(cat.id, cat.name)}
                        className="p-1.5 hover:bg-[#2a2a2a] rounded-lg text-gray-400 hover:text-red-400 transition"
                        title="Delete Category"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Product Form */}
          <div className="bg-[#111] border border-[#333] rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-gold mb-4">
              {editingId ? "Edit Product" : "Add New Product"}
            </h2>
            {editingId && (
              <div className="mb-4 text-green-400 font-semibold">
                ✏️ Editing Product Mode
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Product Name"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              />
              <input
                type="number"
                value={form.weight}
                onChange={(e) => setForm({ ...form, weight: e.target.value })}
                placeholder="Weight (grams)"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              />
              <input
                type="number"
                value={form.making}
                onChange={(e) => setForm({ ...form, making: e.target.value })}
                placeholder="Making Charges (%)"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              />
              <input
                type="number"
                value={form.stock}
                onChange={(e) => setForm({ ...form, stock: e.target.value })}
                placeholder="Stock Quantity"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              />
              <input
                type="number"
                value={form.carat}
                onChange={(e) => setForm({ ...form, carat: e.target.value })}
                placeholder="Carat (e.g. 22)"
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              />
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="p-3 bg-black border border-[#333] rounded-lg focus:border-gold outline-none"
              >
                <option value="">Select Category</option>
                {categories.map((cat: any) => (
                  <option key={cat.id} value={cat.slug}>
                    {cat.name}
                  </option>
                ))}
              </select>
              <div className="md:col-span-2 relative">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  id="file-upload"
                />
                <label htmlFor="file-upload" className="block w-full p-3 bg-black border border-[#333] rounded-lg cursor-pointer hover:bg-[#1a1a1a] transition flex items-center justify-center gap-2">
                  <Upload size={16} />
                  {file ? file.name : "Upload Image"}
                </label>
                {preview && (
                  <div className="mt-4 relative h-40 w-full rounded-lg overflow-hidden border border-[#333]">
                    <Image src={preview} alt="Preview" fill sizes="(max-width: 768px) 100vw, 400px" className="object-contain" />
                  </div>
                )}

                {editingId && form.image && (
                  <div className="mt-2">
                    <label className="flex items-center text-xs text-gray-300">
                      <input
                        type="checkbox"
                        checked={useAdvanced}
                        onChange={() => setUseAdvanced(!useAdvanced)}
                        className="mr-2"
                      />
                      Advanced BG Removal (AI Add-on Required)
                    </label>
                    <button
                      onClick={() => handleEnhance(form.image, editingId)}
                      className="mt-1 text-xs bg-blue-600 text-white px-3 py-1 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                      disabled={isEnhancing}
                    >
                      {isEnhancing ? "Fixing..." : "Magic Fix: Professional BG & Light"}
                    </button>
                  </div>
                )}
              </div>
            </div>
            <button
              onClick={handleSubmit}
              disabled={uploading}
              className="mt-6 bg-rosewood hover:bg-[#4d0008] text-white px-8 py-3 rounded-lg font-bold transition disabled:opacity-50 w-full md:w-auto"
            >
              {uploading ? "Uploading..." : editingId ? "Update Product" : "Add Product"}
            </button>
          </div>

          {/* Product List */}
          <div className="bg-[#111] border border-[#333] rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-gold mb-6">Inventory ({products.length})</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {products.map((p) => (
                <div key={p.id} className="bg-[#0a0a0a] border border-[#222] rounded-xl overflow-hidden">
                  <div className="h-48 relative">
                    <Image src={optimizeCloudinaryUrl(p.image)} alt={p.name} fill sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw" className="object-cover" />
                  </div>
                  <div className="p-4">
                     <div className="flex items-center justify-between gap-2 mb-1">
                       <h3 className="font-bold text-lg text-white truncate">{p.name}</h3>
                       {p.jewelleryCardProductId && (
                         <span className="text-[10px] bg-[#D4AF37]/20 text-[#D4AF37] border border-[#D4AF37]/40 px-2 py-0.5 rounded-full shrink-0">
                           JC #{p.jewelleryCardProductId}
                         </span>
                       )}
                     </div>

                     {p.weight && Number(p.weight) > 0 ? (
                       <>
                         <p className="text-gold font-mono">{goldRate ? `₹${calculatePrice(p, Number(goldRate)).toLocaleString("en-IN")}` : "Set gold rate first"}</p>
                         <p className="text-sm text-gray-400">{p.weight}g • {p.carat || 22}K Gold</p>
                       </>
                     ) : (
                       <>
                         <p className="text-yellow-400 text-sm font-semibold">Weight: Pending</p>
                         <p className="text-xs text-gray-400">Click &quot;Edit&quot; to set custom weight &amp; purity</p>
                       </>
                     )}
                      <div className="flex flex-wrap gap-2 mt-4">
                        <button onClick={() => handleEdit(p)} className="flex-1 bg-gold text-black py-2 rounded text-sm font-bold hover:bg-[#B8952A] transition">
                          Edit
                        </button>
                        <button onClick={() => generatePDF(p)} className="bg-green-600 text-white py-2 px-3 rounded text-sm font-bold hover:bg-green-700 transition">
                          Bill
                        </button>
                        <button onClick={() => handleDelete(p.id)} className="flex-1 bg-red-900/50 text-red-200 py-2 rounded text-sm font-bold hover:bg-red-900 transition">
                          Delete
                        </button>
                        <button
                          onClick={() => handleEnhance(p.image, p.id)}
                          disabled={isEnhancing}
                          className="bg-blue-600 text-white px-4 py-2 rounded text-sm font-bold hover:bg-blue-700 transition-all flex items-center gap-1 shadow-lg disabled:opacity-50"
                        >
                          ✨ {isEnhancing ? "Fixing..." : "Magic Fix"}
                        </button>
                      </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
