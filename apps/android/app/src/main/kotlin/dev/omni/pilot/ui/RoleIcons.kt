package dev.omni.pilot.ui

import androidx.compose.ui.graphics.vector.ImageVector

/** The icon drawn before a staff role's word, keyed by the role's wire name (display only, D335). A member or an unknown word has none. */
fun roleIcon(role: String): ImageVector? = when (role) {
    "trainer" -> AppIcons.Barbell
    "consultant" -> AppIcons.ClipboardText
    "receptionist" -> AppIcons.Waiter
    "manager" -> AppIcons.Briefcase
    "vice_manager" -> AppIcons.ShieldCheck
    "fitness_manager" -> AppIcons.Medal
    "area_manager" -> AppIcons.GlobeHemisphereEast
    "chain_admin" -> AppIcons.Crown
    else -> null
}
