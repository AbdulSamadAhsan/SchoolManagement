import ExpoModulesCore
import Foundation

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest,
                  completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}

public class ClasswellTransportModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ClasswellTransport")
    AsyncFunction("send") { (path: String, school: String, cookie: String, body: String) async throws -> [String: Any] in
      guard path.range(of: "^(login|logout|tracking/RTE-[0-9]+)$", options: .regularExpression) != nil,
            let url = URL(string: "https://classwell-school-manager.vercel.app/api/" + path)
      else { throw URLError(.badURL) }
      let config = URLSessionConfiguration.ephemeral
      config.httpCookieStorage = nil
      config.httpShouldSetCookies = false
      config.urlCache = nil
      config.urlCredentialStorage = nil
      config.timeoutIntervalForResource = 15
      let client = URLSession(configuration: config)
      defer { client.invalidateAndCancel() }
      var request = URLRequest(url: url)
      request.httpMethod = path.hasPrefix("tracking/") ? "PATCH" : "POST"
      request.httpBody = Data(body.utf8)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      if !school.isEmpty { request.setValue(school, forHTTPHeaderField: "X-Classwell-School") }
      if !cookie.isEmpty { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
      let (data, response) = try await client.data(for: request, delegate: NoRedirect())
      guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      return [
        "status": http.statusCode,
        "date": http.value(forHTTPHeaderField: "Date") ?? "",
        "cookie": http.value(forHTTPHeaderField: "Set-Cookie") ?? "",
        "text": String(decoding: data, as: UTF8.self)
      ]
    }
  }
}
