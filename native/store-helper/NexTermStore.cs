// NexTerm 스토어 도우미 — Electron(main)이 자식 프로세스로 띄워 StoreContext를 대신 호출한다.
//
// 왜 별도 exe인가:
//  - Node/Electron에는 WinRT 바인딩이 없다. node 네이티브 애드온(NodeRT 등)은 Electron ABI마다
//    다시 빌드해야 해서 node-pty보다 유지비가 크다.
//  - MSIX로 설치된 앱이 띄운 자식 프로세스는 패키지 ID를 그대로 물려받으므로 StoreContext가 동작한다.
//  - .NET Framework 4.8(Windows 기본 탑재) + Windows.winmd 참조라 런타임을 따로 배포하지 않는다.
//
// 출력 계약(stdout 한 줄 JSON, 종료 코드는 항상 0 — 실패도 JSON으로 알린다):
//   status            → {"ok":true,"owned":bool,"addonFound":bool,"price":"$0.99"|null,"packageIdentity":bool}
//   purchase <hwnd>   → {"ok":true,"result":"purchased|alreadyOwned|cancelled|failed|unavailable","detail":"..."}
//   실패              → {"ok":false,"error":"..."}
// 파싱은 src/main/services/license-helper-protocol.ts가 맡는다. 필드를 바꾸면 그쪽 테스트도 같이 바꿀 것.
//
// C# 5 문법만 쓴다(문자열 보간·?. 없음). VS Build Tools가 없을 때 Windows 기본 csc(C# 5)로도 빌드되게.
using System;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using Windows.Services.Store;

namespace NexTermStore
{
    [ComImport]
    [Guid("3E68D4BD-7135-4D10-8018-9FB6D9F33FA1")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IInitializeWithWindow
    {
        void Initialize(IntPtr hwnd);
    }

    internal static class Program
    {
        // Partner Center 애드온의 "제품 ID"(InAppOfferToken). Store ID(9N…)는 애드온을 다시 만들면 바뀌므로 쓰지 않는다.
        private const string ProductId = "nexterm_pro";

        [STAThread]
        private static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            string json;
            try
            {
                string command = args.Length > 0 ? args[0] : "status";
                if (command == "status")
                {
                    json = StatusAsync().GetAwaiter().GetResult();
                }
                else if (command == "purchase")
                {
                    IntPtr hwnd = IntPtr.Zero;
                    if (args.Length > 1)
                    {
                        long raw;
                        if (long.TryParse(args[1], out raw)) hwnd = new IntPtr(raw);
                    }
                    json = PurchaseAsync(hwnd).GetAwaiter().GetResult();
                }
                else
                {
                    json = Fail("unknown command: " + command);
                }
            }
            catch (Exception ex)
            {
                // 패키지 밖에서 실행하면 여기로 온다(StoreContext가 예외). main은 캐시로 넘어간다.
                json = Fail(ex.GetType().Name + ": " + ex.Message);
            }

            Console.WriteLine(json);
            return 0;
        }

        private static async Task<string> StatusAsync()
        {
            StoreContext context = StoreContext.GetDefault();
            // 스토어는 오프라인에서도 캐시된 라이선스를 돌려준다.
            StoreAppLicense license = await context.GetAppLicenseAsync().AsTask();
            bool owned = license.AddOnLicenses.Values.Any(
                l => l.IsActive && string.Equals(l.InAppOfferToken, ProductId, StringComparison.OrdinalIgnoreCase));

            string price = null;
            bool found = false;
            try
            {
                StoreProduct product = await FindAsync(context);
                if (product != null)
                {
                    found = true;
                    price = product.Price.FormattedPrice;
                }
            }
            catch (Exception)
            {
                // 가격 조회는 네트워크가 필요하다. 오프라인이면 라이선스만 돌려준다.
            }

            return "{\"ok\":true,\"owned\":" + Bool(owned) + ",\"addonFound\":" + Bool(found) +
                   ",\"price\":" + Str(price) + ",\"packageIdentity\":" + Bool(HasPackageIdentity()) + "}";
        }

        // 진단용. 패키지 밖에서도 StoreContext는 예외 없이 "미소유"를 돌려주기 때문에, 이 값이 없으면
        // 플라이트 설치본에서 자식 프로세스가 패키지 ID를 물려받았는지 로그로 확인할 길이 없다.
        private const int AppModelErrorNoPackage = 15700;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetCurrentPackageFullName(ref uint packageFullNameLength, StringBuilder packageFullName);

        private static bool HasPackageIdentity()
        {
            uint length = 0;
            return GetCurrentPackageFullName(ref length, null) != AppModelErrorNoPackage;
        }

        private static async Task<string> PurchaseAsync(IntPtr hwnd)
        {
            StoreContext context = StoreContext.GetDefault();
            if (hwnd != IntPtr.Zero)
            {
                // 데스크톱 앱은 결제 창의 부모 창을 알려 줘야 한다. 빠뜨리면 결제 창이 안 뜨고 예외가 난다.
                ((IInitializeWithWindow)(object)context).Initialize(hwnd);
            }

            StoreProduct product = await FindAsync(context);
            if (product == null)
            {
                return Result("unavailable", "add-on not found");
            }

            StorePurchaseResult result = await product.RequestPurchaseAsync().AsTask();
            string detail = result.ExtendedError != null ? result.ExtendedError.Message : "";
            switch (result.Status)
            {
                case StorePurchaseStatus.Succeeded: return Result("purchased", detail);
                case StorePurchaseStatus.AlreadyPurchased: return Result("alreadyOwned", detail);
                case StorePurchaseStatus.NotPurchased: return Result("cancelled", detail);
                default: return Result("failed", result.Status + " " + detail);
            }
        }

        private static async Task<StoreProduct> FindAsync(StoreContext context)
        {
            // 애드온이 인증되기 전이거나 판매하지 않는 지역이면 목록에 없다.
            StoreProductQueryResult result = await context.GetAssociatedStoreProductsAsync(new[] { "Durable" }).AsTask();
            return result.Products.Values.FirstOrDefault(
                p => string.Equals(p.InAppOfferToken, ProductId, StringComparison.OrdinalIgnoreCase));
        }

        private static string Result(string result, string detail)
        {
            return "{\"ok\":true,\"result\":" + Str(result) + ",\"detail\":" + Str(detail) + "}";
        }

        private static string Fail(string error)
        {
            return "{\"ok\":false,\"error\":" + Str(error) + "}";
        }

        private static string Bool(bool v)
        {
            return v ? "true" : "false";
        }

        private static string Str(string s)
        {
            if (s == null) return "null";
            StringBuilder sb = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"' || c == '\\') { sb.Append('\\').Append(c); }
                else if (c < 0x20) { sb.Append("\\u").Append(((int)c).ToString("x4")); }
                else { sb.Append(c); }
            }
            return sb.Append('"').ToString();
        }
    }
}
