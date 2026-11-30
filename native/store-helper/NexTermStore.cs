// NexTerm 스토어 도우미 — Electron(main)이 자식 프로세스로 띄워 StoreContext를 대신 호출한다.
//
// 왜 별도 exe인가:
//  - Node/Electron에는 WinRT 바인딩이 없다. node 네이티브 애드온(NodeRT 등)은 Electron ABI마다
//    다시 빌드해야 해서 node-pty보다 유지비가 크다.
//  - MSIX로 설치된 앱이 띄운 자식 프로세스는 패키지 ID를 그대로 물려받으므로 StoreContext가 동작한다.
//  - .NET Framework 4.8(Windows 기본 탑재) + Windows.winmd 참조라 런타임을 따로 배포하지 않는다.
//
// 출력 계약(stdout 한 줄 JSON, 종료 코드는 항상 0 — 실패도 JSON으로 알린다):
//   status            → {"ok":true,"owned":bool,"addonFound":bool,"price":"$0.99"|null,"catalogError":str|null,"packageIdentity":true}
//   패키지 ID 없음     → {"ok":false,"error":"no package identity"}  (스토어를 부르지 않는다)
//   purchase <hwnd>   → {"ok":true,"result":"purchased|alreadyOwned|cancelled|failed|unavailable","detail":"..."}
//   실패              → {"ok":false,"error":"..."}
// 파싱은 src/main/services/license-helper-protocol.ts가 맡는다. 필드를 바꾸면 그쪽 테스트도 같이 바꿀 것.
//
// C# 5 문법만 쓴다(문자열 보간·?. 없음). VS Build Tools가 없을 때 Windows 기본 csc(C# 5)로도 빌드되게.
using System;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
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

        // 가격(카탈로그) 조회는 네트워크를 탄다. 늦어도 소유 여부 응답까지 막지 않게 따로 끊는다.
        // main의 status 제한 시간(20초)보다 충분히 짧아야 한다.
        private const int CatalogTimeoutMs = 8000;
        // status 전체 예산. main(license-service.ts STATUS_TIMEOUT_MS = 20초)보다 충분히 짧게 — 프로세스 기동 시간 포함.
        private const int StatusBudgetMs = 15000;

        private static string _json;
        private static ApplicationContext _loop;

        // Store API(특히 RequestPurchaseAsync)는 UI 스레드에서 불러야 한다. 콘솔 앱의 [STAThread]만으로는
        // 첫 await 뒤에 스레드 풀로 넘어가 결제 창이 안 뜨거나 0x80070578이 날 수 있다.
        // 그래서 WinForms 메시지 루프를 돌리고 그 동기화 컨텍스트 위에서 전부 실행한다 — await가 늘 이 스레드로 돌아온다.
        [STAThread]
        private static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            _loop = new ApplicationContext();
            SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
            SynchronizationContext.Current.Post(delegate { Start(args); }, null);
            Application.Run(_loop);

            Console.WriteLine(_json ?? Fail("no result"));
            return 0;
        }

        private static async void Start(string[] args)
        {
            try
            {
                _json = await RunAsync(args);
            }
            catch (Exception ex)
            {
                _json = Fail(ex.GetType().Name + ": " + ex.Message);
            }
            finally
            {
                _loop.ExitThread();
            }
        }

        private static async Task<string> RunAsync(string[] args)
        {
            // 패키지 밖 StoreContext는 예외 없이 "미소유"를 준다. 그 응답을 믿으면 구매자의 캐시가 무료로 덮이므로
            // 스토어를 부르기 전에 막고 오류로 돌려준다(main은 캐시를 유지).
            if (!HasPackageIdentity())
            {
                return Fail("no package identity");
            }

            string command = args.Length > 0 ? args[0] : "status";
            if (command == "status")
            {
                return await StatusAsync();
            }
            if (command == "purchase")
            {
                IntPtr hwnd = IntPtr.Zero;
                if (args.Length > 1)
                {
                    long raw;
                    if (long.TryParse(args[1], out raw)) hwnd = new IntPtr(raw);
                }
                return await PurchaseAsync(hwnd);
            }
            return Fail("unknown command: " + command);
        }

        private static async Task<string> StatusAsync()
        {
            Stopwatch clock = Stopwatch.StartNew();
            StoreContext context = StoreContext.GetDefault();
            // 스토어는 오프라인에서도 캐시된 라이선스를 돌려준다.
            StoreAppLicense license = await context.GetAppLicenseAsync().AsTask();
            bool owned = license.AddOnLicenses.Values.Any(
                l => l.IsActive && string.Equals(l.InAppOfferToken, ProductId, StringComparison.OrdinalIgnoreCase));

            // 소유 여부는 이미 확보했다. 가격 조회에는 전체 예산에서 남은 시간만 준다 — main이 20초에 도우미를
            // 끊기 전에 반드시 JSON을 내보내야 소유 응답이 버려지지 않는다.
            int remaining = (int)Math.Min(CatalogTimeoutMs, StatusBudgetMs - clock.ElapsedMilliseconds);
            CatalogResult catalog = await FindAsync(context, remaining);
            bool found = catalog.Product != null;
            string price = found ? catalog.Product.Price.FormattedPrice : null;

            return "{\"ok\":true,\"owned\":" + Bool(owned) + ",\"addonFound\":" + Bool(found) +
                   ",\"price\":" + Str(price) + ",\"catalogError\":" + Str(catalog.Error) +
                   ",\"packageIdentity\":true}";
        }

        // 길이 0으로 부르면 패키지가 있을 때만 ERROR_INSUFFICIENT_BUFFER(122)가 온다. 그 밖의 값은 모두 "없음"으로 본다.
        private const int ErrorInsufficientBuffer = 122;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetCurrentPackageFullName(ref uint packageFullNameLength, StringBuilder packageFullName);

        private static bool HasPackageIdentity()
        {
            uint length = 0;
            return GetCurrentPackageFullName(ref length, null) == ErrorInsufficientBuffer;
        }

        private static async Task<string> PurchaseAsync(IntPtr hwnd)
        {
            StoreContext context = StoreContext.GetDefault();
            if (hwnd != IntPtr.Zero)
            {
                // 데스크톱 앱은 결제 창의 부모 창을 알려 줘야 한다. 빠뜨리면 결제 창이 안 뜨고 예외가 난다.
                // 부모가 다른 프로세스(Electron)의 창이다 — 플라이트에서 표시·포커스·취소를 확인할 것.
                ((IInitializeWithWindow)(object)context).Initialize(hwnd);
            }

            // 결제 창이 뜨기 전 단계(상품 찾기)는 짧게 끊는다. 긴 대기는 사용자가 결제 창을 다루는 동안만 허용.
            CatalogResult found = await FindAsync(context, CatalogTimeoutMs);
            if (found.Error != null)
            {
                // 네트워크·스토어 서버 오류는 "판매 안 함"과 다르다. 사용자에게 다시 시도하라고 안내하도록 failed.
                return Result("failed", "catalog: " + found.Error);
            }
            if (found.Product == null)
            {
                return Result("unavailable", "add-on not found");
            }

            // 여기의 await는 Start()가 잡은 WinForms 컨텍스트로 돌아온 뒤라 UI 스레드에서 결제 창을 연다.
            StorePurchaseResult result = await found.Product.RequestPurchaseAsync().AsTask();
            string detail = result.ExtendedError != null ? result.ExtendedError.Message : "";
            switch (result.Status)
            {
                case StorePurchaseStatus.Succeeded: return Result("purchased", detail);
                case StorePurchaseStatus.AlreadyPurchased: return Result("alreadyOwned", detail);
                case StorePurchaseStatus.NotPurchased: return Result("cancelled", detail);
                default: return Result("failed", result.Status + " " + detail);
            }
        }

        private sealed class CatalogResult
        {
            public StoreProduct Product;
            public string Error;
        }

        /// <summary>
        /// 애드온 상품 조회. timeoutMs 안에 끝나지 않으면 취소를 요청하고 "catalog timeout"을 돌려준다.
        /// 내부 await는 ConfigureAwait(false) — 시간 초과 뒤 늦게 끝나는 작업이 종료 중인 UI 컨텍스트로 돌아가지 않게.
        /// 호출한 쪽의 await는 자기 컨텍스트(UI)로 복귀하므로 결제 호출의 스레드 요건에는 영향이 없다.
        /// </summary>
        private static async Task<CatalogResult> FindAsync(StoreContext context, int timeoutMs)
        {
            CatalogResult r = new CatalogResult();
            if (timeoutMs <= 0)
            {
                r.Error = "catalog timeout";
                return r;
            }

            CancellationTokenSource cts = new CancellationTokenSource();
            Task<StoreProductQueryResult> query =
                context.GetAssociatedStoreProductsAsync(new[] { "Durable" }).AsTask(cts.Token);
            Task first = await Task.WhenAny(query, Task.Delay(timeoutMs)).ConfigureAwait(false);
            if (first != query)
            {
                cts.Cancel();
                // 늦은 완료·취소·오류는 관찰만 하고 버린다(관찰되지 않은 예외 방지)
                Task observed = query.ContinueWith(t => { var ignored = t.Exception; }, TaskContinuationOptions.ExecuteSynchronously);
                GC.KeepAlive(observed);
                r.Error = "catalog timeout";
                return r;
            }

            StoreProductQueryResult result;
            try
            {
                result = await query.ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                r.Error = ex.Message;
                return r;
            }

            if (result.ExtendedError != null)
            {
                r.Error = result.ExtendedError.Message;
                return r;
            }
            // 오류 없이 비어 있으면 애드온이 인증 전이거나 판매 지역 밖이다.
            r.Product = result.Products.Values.FirstOrDefault(
                p => string.Equals(p.InAppOfferToken, ProductId, StringComparison.OrdinalIgnoreCase));
            return r;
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
