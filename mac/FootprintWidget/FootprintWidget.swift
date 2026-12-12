import SwiftUI
import WidgetKit

// Desktop widget: how many countries the owner has been to, and how many photos, videos and memories.
// The app writes the numbers into the shared app group whenever something changes.

struct Summary {
    var visited = 0, total = 195, photos = 0, videos = 0, memories = 0, cities = 0
    var lastPlace = ""

    static let group = "group.com.willietengg.footprint"
    static var zh: Bool { Locale.preferredLanguages.first?.hasPrefix("zh") == true }

    static func load() -> Summary {
        guard let d = UserDefaults(suiteName: group)?.dictionary(forKey: "summary") else { return Summary() }
        var s = Summary()
        s.visited = d["visited"] as? Int ?? 0
        s.total = d["total"] as? Int ?? 195
        s.photos = d["photos"] as? Int ?? 0
        s.videos = d["videos"] as? Int ?? 0
        s.memories = d["memories"] as? Int ?? s.photos + s.videos
        s.cities = d["cities"] as? Int ?? 0
        s.lastPlace = (zh ? d["lastPlaceZh"] : d["lastPlace"]) as? String ?? ""
        return s
    }

    static let sample = Summary(visited: 23, total: 195, photos: 1840, videos: 96, memories: 1936, cities: 41, lastPlace: "Tokyo, Japan")
}

struct Entry: TimelineEntry {
    let date: Date
    let summary: Summary
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: .now, summary: .sample) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: .now, summary: context.isPreview ? .sample : .load()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        // The app asks for a refresh whenever the numbers change; check again every few hours anyway.
        completion(Timeline(entries: [Entry(date: .now, summary: .load())], policy: .after(.now.addingTimeInterval(4 * 3600))))
    }
}

// MARK: - Looks

private let zh = Summary.zh
private func L(_ zhText: String, _ en: String) -> String { zh ? zhText : en }

struct Ring: View {
    let value: Double
    var body: some View {
        ZStack {
            Circle().stroke(.white.opacity(0.12), lineWidth: 7)
            Circle()
                .trim(from: 0, to: max(0.02, min(1, value)))
                .stroke(AngularGradient(colors: [Color(red: 0.45, green: 0.75, blue: 1), Color(red: 0.7, green: 0.55, blue: 1), Color(red: 0.45, green: 0.75, blue: 1)],
                                        center: .center), style: StrokeStyle(lineWidth: 7, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
    }
}

struct CountriesBlock: View {
    let s: Summary
    var body: some View {
        ZStack {
            Ring(value: Double(s.visited) / Double(max(1, s.total)))
            VStack(spacing: 0) {
                Text("\(s.visited)").font(.system(size: 30, weight: .bold, design: .rounded))
                Text("/ \(s.total)").font(.system(size: 11, weight: .medium)).foregroundStyle(.white.opacity(0.6))
            }
        }
    }
}

struct Stat: View {
    let icon: String, value: Int, label: String
    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon).font(.system(size: 11)).foregroundStyle(Color(red: 0.6, green: 0.8, blue: 1)).frame(width: 14)
            Text(value.formatted()).font(.system(size: 14, weight: .semibold, design: .rounded))
            Text(label).font(.system(size: 11)).foregroundStyle(.white.opacity(0.6))
            Spacer(minLength: 0)
        }
    }
}

struct FootprintWidgetView: View {
    @Environment(\.widgetFamily) var family
    let entry: Entry

    var body: some View {
        let s = entry.summary
        Group {
            if family == .systemSmall {
                VStack(alignment: .leading, spacing: 6) {
                    Text("FOOTPRINT").font(.system(size: 9, weight: .semibold)).kerning(1.5).foregroundStyle(.white.opacity(0.55))
                    CountriesBlock(s: s).frame(width: 78, height: 78).frame(maxWidth: .infinity)
                    Text(L("个国家 · \(s.memories.formatted()) 个回忆", "countries · \(s.memories.formatted()) memories"))
                        .font(.system(size: 10, weight: .medium)).foregroundStyle(.white.opacity(0.75))
                        .frame(maxWidth: .infinity).lineLimit(1).minimumScaleFactor(0.7)
                }
            } else {
                HStack(spacing: 16) {
                    VStack(spacing: 6) {
                        CountriesBlock(s: s).frame(width: 92, height: 92)
                        Text(L("去过的国家", "countries")).font(.system(size: 10, weight: .medium)).foregroundStyle(.white.opacity(0.65))
                    }
                    VStack(alignment: .leading, spacing: 5) {
                        Text("FOOTPRINT").font(.system(size: 9, weight: .semibold)).kerning(1.5).foregroundStyle(.white.opacity(0.55))
                        Stat(icon: "sparkles", value: s.memories, label: L("个回忆", "memories"))
                        Stat(icon: "photo", value: s.photos, label: L("张照片", "photos"))
                        Stat(icon: "video", value: s.videos, label: L("个视频", "videos"))
                        Stat(icon: "building.2", value: s.cities, label: L("个城市", "cities"))
                        if !s.lastPlace.isEmpty {
                            Text(L("最近：", "Latest: ") + s.lastPlace).font(.system(size: 10)).foregroundStyle(.white.opacity(0.55)).lineLimit(1)
                        }
                    }
                }
            }
        }
        .foregroundStyle(.white)
        .containerBackground(for: .widget) {
            LinearGradient(colors: [Color(red: 0.02, green: 0.03, blue: 0.08), Color(red: 0.07, green: 0.11, blue: 0.24)],
                           startPoint: .top, endPoint: .bottom)
        }
    }
}

struct FootprintWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "FootprintWidget", provider: Provider()) { FootprintWidgetView(entry: $0) }
            .configurationDisplayName("Footprint")
            .description(L("去过多少个国家、存了多少回忆", "Countries you've been to and memories you've kept"))
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct FootprintWidgetBundle: WidgetBundle {
    var body: some Widget { FootprintWidget() }
}
