package com.minyadelivery.core.domain

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.verify.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ArchitectureTest {

    private fun mainKotlinFiles() = Konsist
        .scopeFromProject()
        .files
        .filter { file ->
            val normalized = file.path.replace('\\', '/')
            normalized.contains("/src/main/")
        }

    @Test
    fun domainHasNoAndroidOrNetworkImports() {
        val domainFiles = mainKotlinFiles().filter { file ->
            file.path.replace('\\', '/').contains("/core/domain/src/main/")
        }
        assertTrue("Expected production Kotlin files in core/domain", domainFiles.isNotEmpty())

        val forbiddenPrefixes = listOf(
            "android.",
            "androidx.",
            "okhttp3.",
            "retrofit2.",
            "io.ktor.",
            "com.google.android.",
            "com.minyadelivery.core.network.",
            "com.minyadelivery.core.data.",
            "com.minyadelivery.core.designsystem.",
            "com.minyadelivery.feature.",
        )

        domainFiles.assertFalse { file ->
            file.imports.any { imp ->
                forbiddenPrefixes.any { prefix -> imp.name.startsWith(prefix) }
            }
        }
    }

    @Test
    fun featuresDoNotDependOnEachOther() {
        val featureFiles = mainKotlinFiles().filter { file ->
            file.path.replace('\\', '/').contains("/feature/")
        }

        featureFiles.assertFalse { file ->
            val normalized = file.path.replace('\\', '/')
            val match = Regex("/feature/([^/]+)/src/main/").find(normalized)
            val ownFeature = match?.groupValues?.get(1) ?: return@assertFalse false
            file.imports.any { imp ->
                val target = Regex("^com\\.minyadelivery\\.feature\\.([^.]+)\\.").find(imp.name)?.groupValues?.get(1)
                target != null && target != ownFeature
            }
        }
    }

    @Test
    fun colourLiteralsExistOnlyInDesignsystem() {
        val nonDesignSystemFiles = mainKotlinFiles().filter { file ->
            !file.path.replace('\\', '/').contains("/core/designsystem/src/main/")
        }
        assertTrue("Expected production files outside designsystem", nonDesignSystemFiles.isNotEmpty())

        val colorLiteralRegex = Regex("""Color\(\s*0x[0-9A-Fa-f]+""")
        val hexStringColorRegex = Regex("""parseColor\(""")
        val namedComposeColorRegex = Regex("""\bColor\.(Red|Green|Blue|Black|White|Gray|LightGray|DarkGray|Yellow|Cyan|Magenta|Transparent|Unspecified)\b""")

        nonDesignSystemFiles.assertFalse { file ->
            val importsComposeColor = file.imports.any { it.name == "androidx.compose.ui.graphics.Color" }
            importsComposeColor ||
                colorLiteralRegex.containsMatchIn(file.text) ||
                hexStringColorRegex.containsMatchIn(file.text) ||
                namedComposeColorRegex.containsMatchIn(file.text)
        }
    }
}
