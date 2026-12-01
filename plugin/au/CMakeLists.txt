# Sigma DS for Logic: an Audio Unit (AUv2) made from the plugin's CLAP build with clap-wrapper
# (github.com/free-audio/clap-wrapper, MIT; Apple's AudioUnitSDK, Apache 2.0). The .component carries the CLAP
# (with sigma_ds.dat in its Resources) inside Contents/PlugIns, so it is one self-contained bundle.
#
#   cmake -S plugin/au -B plugin/target/au -DSIGMA_CLAP="plugin/target/bundled/Sigma DS.clap"
#   cmake --build plugin/target/au --config Release
#
# SDKs are looked for in ~/sigma-toolchain/src (clap, clap-wrapper, AudioUnitSDK; plain git clones).
cmake_minimum_required(VERSION 3.21)
set(CMAKE_OSX_DEPLOYMENT_TARGET 11.0 CACHE STRING "Minimum macOS version")
project(sigma_ds_au VERSION 0.4.1 LANGUAGES C CXX OBJC OBJCXX)

set(SRC "$ENV{HOME}/sigma-toolchain/src")
set(CLAP_SDK_ROOT "${SRC}/clap" CACHE PATH "")
set(AUDIOUNIT_SDK_ROOT "${SRC}/AudioUnitSDK" CACHE PATH "")
set(SIGMA_CLAP "" CACHE FILEPATH "the built Sigma DS.clap bundle")
if (NOT EXISTS "${SIGMA_CLAP}")
    message(FATAL_ERROR "set SIGMA_CLAP to the built 'Sigma DS.clap'")
endif()

# the latest AudioUnitSDK needs C++23 (std::expected)
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
add_subdirectory("${SRC}/clap-wrapper" clap-wrapper)
# the newest AudioUnitSDK trips clap-wrapper's -Werror (pedantic macros, nonblocking/noexcept)
target_compile_options(clap-wrapper-compile-options INTERFACE -Wno-error)

add_library(sigma_ds_au MODULE)
target_add_auv2_wrapper(
    TARGET sigma_ds_au
    OUTPUT_NAME "Sigma DS"
    BUNDLE_IDENTIFIER "no.sigma.sigma-ds"
    BUNDLE_VERSION "${PROJECT_VERSION}"
    MANUFACTURER_NAME "Sigma"
    MANUFACTURER_CODE "Sigm"
    SUBTYPE_CODE "Sgds"
    INSTRUMENT_TYPE "aumu"
    MACOSX_EMBEDDED_CLAP_LOCATION "${SIGMA_CLAP}"
)
