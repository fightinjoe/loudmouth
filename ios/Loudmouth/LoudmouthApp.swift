//
//  LoudmouthApp.swift
//  Loudmouth
//
//  Created by Aaron Wheeler on 4/22/26.
//

import SwiftUI

@main
struct LoudmouthApp: App {
    @State private var library: LibraryModel
    @State private var router: PaneRouter

    init() {
        // Missing registration never prevents access to the local library.
        APIIdentity.configureAtStartup()
        let library: LibraryModel
        do {
            library = LibraryModel(store: try LibraryStore.open(), unavailableMessage: nil)
        } catch {
            library = LibraryModel(store: nil, unavailableMessage: LibraryUnavailableError.defaultMessage)
        }
        _library = State(initialValue: library)
        _router = State(initialValue: PaneRouter())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(library)
                .environment(router)
        }
    }
}
