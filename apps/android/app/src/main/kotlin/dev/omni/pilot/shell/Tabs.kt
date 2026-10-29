package dev.omni.pilot.shell

import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DateRange
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import dev.omni.pilot.account.AccountScreen
import dev.omni.pilot.account.AccountViewModel
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

enum class Tab(val key: String, val titleKey: String) {
    Home("home", K.TABS_HOME),
    Appointments("appointments", K.TABS_APPOINTMENTS),
    Branch("branch", K.TABS_BRANCH),
    Inbox("inbox", K.TABS_INBOX),
    Account("account", K.TABS_ACCOUNT),
}

private fun Tab.icon(): ImageVector = when (this) {
    Tab.Home -> Icons.Outlined.Home
    Tab.Appointments -> Icons.Outlined.DateRange
    Tab.Branch -> Icons.Outlined.Place
    Tab.Inbox -> Icons.Outlined.Notifications
    Tab.Account -> Icons.Outlined.Person
}

/** The signed-in shell: five tabs, each keeping its own state while another is shown. */
@Composable
fun Tabs(me: Me, roles: List<ActingRole>, account: AccountViewModel, modifier: Modifier = Modifier) {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val current = entry?.destination?.route
    val c = LocalOmniColors.current
    Scaffold(
        modifier = modifier.testTag("tabs-root"),
        containerColor = c.bg,
        bottomBar = {
            NavigationBar(containerColor = c.surface) {
                for (tab in Tab.entries) {
                    NavigationBarItem(
                        selected = current == tab.key,
                        onClick = {
                            nav.navigate(tab.key) {
                                popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        icon = { Icon(tab.icon(), contentDescription = null) },
                        label = { Text(str(tab.titleKey)) },
                        modifier = Modifier.heightIn(min = 48.dp).testTag("tab-${tab.key}"),
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = c.onAccent,
                            selectedTextColor = c.text,
                            unselectedIconColor = c.muted,
                            unselectedTextColor = c.muted,
                            indicatorColor = c.accent,
                        ),
                    )
                }
            }
        },
    ) { padding ->
        NavHost(nav, startDestination = Tab.Home.key, modifier = Modifier.padding(padding)) {
            for (tab in Tab.entries) {
                composable(tab.key) {
                    if (tab == Tab.Account) AccountScreen(account, me, roles) else PlaceholderScreen(tab.titleKey)
                }
            }
        }
    }
}
