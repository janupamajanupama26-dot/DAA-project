
#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;

// ================================================
// EVENTKIT - SMART EQUIPMENT ALLOCATION ENGINE
//
// Algorithms:
// 1. Merge Sort
// 2. Greedy Interval / Resource Availability Check
// 3. 0/1 Knapsack Dynamic Programming
// 4. Backtracking
// ================================================

// ---------------- DATA STRUCTURES ----------------

struct Booking {
    int start;
    int end;
    int quantity;
};

struct Equipment {
    int id;
    int required;
    int unitCost;
    int priority;
    int totalQuantity;
    int available;
    int totalCost;
    vector<Booking> bookings;
};

struct TimePoint {
    int time;
    int quantityChange;
};

struct SearchResult {
    vector<int> quantities;
    long long bestValue = -1;
    long long bestCost = 0;
};

// ================================================
// ALGORITHM 1: MERGE SORT
// Sort equipment by rental cost.
// Time Complexity: O(n log n)
// ================================================

void merge(vector<Equipment>& items, int left, int mid, int right) {
    vector<Equipment> temp;

    int i = left;
    int j = mid + 1;

    while (i <= mid && j <= right) {
        if (items[i].unitCost <= items[j].unitCost) {
            temp.push_back(items[i++]);
        } else {
            temp.push_back(items[j++]);
        }
    }

    while (i <= mid) {
        temp.push_back(items[i++]);
    }

    while (j <= right) {
        temp.push_back(items[j++]);
    }

    for (int k = 0; k < static_cast<int>(temp.size()); k++) {
        items[left + k] = temp[k];
    }
}

void mergeSort(vector<Equipment>& items, int left, int right) {
    if (left >= right) {
        return;
    }

    int mid = left + (right - left) / 2;

    mergeSort(items, left, mid);
    mergeSort(items, mid + 1, right);

    merge(items, left, mid, right);
}

// ================================================
// ALGORITHM 2: RESOURCE-AWARE INTERVAL CHECK
//
// Finds maximum simultaneous booked quantity
// during the requested event interval.
//
// Time Complexity: O(b log b), where b is
// the number of existing bookings.
// ================================================

int calculateAvailable(
    const Equipment& item,
    int eventStart,
    int eventEnd
) {
    vector<TimePoint> points;

    for (const Booking& booking : item.bookings) {

        // Ignore bookings outside the event interval.
        if (booking.start >= eventEnd ||
            booking.end <= eventStart) {
            continue;
        }

        int start = max(booking.start, eventStart);
        int end = min(booking.end, eventEnd);

        points.push_back({start, booking.quantity});
        points.push_back({end, -booking.quantity});
    }

    // End times are processed before start times
    // when both have the same timestamp.
    sort(points.begin(), points.end(),
        [](const TimePoint& a, const TimePoint& b) {
            if (a.time == b.time) {
                return a.quantityChange < b.quantityChange;
            }
            return a.time < b.time;
        });

    int active = 0;
    int maximumBooked = 0;

    for (const TimePoint& point : points) {
        active += point.quantityChange;
        maximumBooked = max(maximumBooked, active);
    }

    return max(0, item.totalQuantity - maximumBooked);
}

// ================================================
// ALGORITHM 3: 0/1 KNAPSACK DYNAMIC PROGRAMMING
//
// Weight = total rental cost.
// Value = priority * required quantity.
//
// Time Complexity: O(nB)
// Space Complexity: O(nB)
// ================================================

vector<int> knapsack(
    const vector<Equipment>& items,
    int budget
) {
    int n = static_cast<int>(items.size());

    vector<vector<long long>> dp(
        n + 1,
        vector<long long>(budget + 1, 0)
    );

    for (int i = 1; i <= n; i++) {

        int weight = items[i - 1].totalCost;
        long long value =
            static_cast<long long>(items[i - 1].priority) *
            items[i - 1].required;

        for (int w = 0; w <= budget; w++) {

            dp[i][w] = dp[i - 1][w];

            if (weight <= w) {
                dp[i][w] = max(
                    dp[i][w],
                    dp[i - 1][w - weight] + value
                );
            }
        }
    }

    vector<int> selected(n, 0);

    int remainingBudget = budget;

    for (int i = n; i >= 1; i--) {

        if (dp[i][remainingBudget] !=
            dp[i - 1][remainingBudget]) {

            selected[i - 1] = 1;
            remainingBudget -= items[i - 1].totalCost;
        }
    }

    return selected;
}

// ================================================
// ALGORITHM 4: BACKTRACKING
//
// Finds the best combination of complete equipment
// requirements within the budget.
//
// A requirement is either fully allocated or skipped.
// Partial allocations are not considered.
//
// Time Complexity: O(2^n) worst case.
// ================================================

void backtrack(
    const vector<Equipment>& items,
    int index,
    int budget,
    long long currentCost,
    long long currentValue,
    vector<int>& current,
    SearchResult& result
) {
    if (currentCost > budget) {
        return;
    }

    if (index == static_cast<int>(items.size())) {

        if (currentValue > result.bestValue ||
            (currentValue == result.bestValue &&
             currentCost < result.bestCost)) {

            result.bestValue = currentValue;
            result.bestCost = currentCost;
            result.quantities = current;
        }

        return;
    }

    const Equipment& item = items[index];

    // Choice 1: Allocate the complete requirement.
    if (item.available >= item.required) {

        long long cost =
            static_cast<long long>(item.required) *
            item.unitCost;

        if (currentCost + cost <= budget) {

            current[index] = item.required;

            backtrack(
                items,
                index + 1,
                budget,
                currentCost + cost,
                currentValue +
                    static_cast<long long>(item.required) *
                    item.priority,
                current,
                result
            );
        }
    }

    // Choice 2: Skip the requirement.
    current[index] = 0;

    backtrack(
        items,
        index + 1,
        budget,
        currentCost,
        currentValue,
        current,
        result
    );
}

// ================================================
// MAIN PROGRAM
//
// Input:
// budget numberOfItems
// eventStart eventEnd
//
// For each equipment:
// id required unitCost priority totalQuantity bookingCount
//
// For every existing booking:
// bookingStart bookingEnd bookingQuantity
//
// Time format: minutes from midnight.
//
// Output:
// EVENTKIT_RESULT
// equipmentId allocatedQuantity cost available knapsackFlag
// SUMMARY totalCost allocatedTypes allocatedUnits
// ================================================

int main() {

    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int budget;
    int n;

    if (!(cin >> budget >> n)) {
        cerr << "ERROR: Invalid input header.\n";
        return 1;
    }

    if (budget < 0 || budget > 1000000 ||
        n < 0 || n > 100) {

        cerr << "ERROR: Budget or equipment count is outside allowed limits.\n";
        return 1;
    }

    int eventStart;
    int eventEnd;

    if (!(cin >> eventStart >> eventEnd) ||
        eventStart < 0 ||
        eventEnd > 1440 ||
        eventStart >= eventEnd) {

        cerr << "ERROR: Invalid event time interval.\n";
        return 1;
    }

    vector<Equipment> items;
    items.reserve(n);

    // Read equipment and booking information.
    for (int i = 0; i < n; i++) {

        Equipment item;
        int bookingCount;

        if (!(cin >>
            item.id >>
            item.required >>
            item.unitCost >>
            item.priority >>
            item.totalQuantity >>
            bookingCount)) {

            cerr << "ERROR: Invalid equipment input.\n";
            return 1;
        }

        if (
            item.id <= 0 ||
            item.required <= 0 ||
            item.unitCost < 0 ||
            item.priority < 1 ||
            item.priority > 5 ||
            item.totalQuantity < 0 ||
            bookingCount < 0 ||
            bookingCount > 10000
        ) {
            cerr << "ERROR: Invalid equipment values.\n";
            return 1;
        }

        item.bookings.reserve(bookingCount);

        for (int j = 0; j < bookingCount; j++) {

            Booking booking;

            if (!(cin >>
                booking.start >>
                booking.end >>
                booking.quantity)) {

                cerr << "ERROR: Invalid booking input.\n";
                return 1;
            }

            if (
                booking.start < 0 ||
                booking.end > 1440 ||
                booking.start >= booking.end ||
                booking.quantity <= 0
            ) {
                cerr << "ERROR: Invalid booking values.\n";
                return 1;
            }

            item.bookings.push_back(booking);
        }

        item.totalCost = item.required * item.unitCost;

        item.available = calculateAvailable(
            item,
            eventStart,
            eventEnd
        );

        items.push_back(item);
    }

    // --------------------------------------------
    // STEP 1: MERGE SORT
    // --------------------------------------------

    mergeSort(
        items,
        0,
        static_cast<int>(items.size()) - 1
    );

    // --------------------------------------------
    // STEP 2: RESOURCE AVAILABILITY
    // Already calculated from overlapping bookings.
    // --------------------------------------------

    // --------------------------------------------
    // STEP 3: KNAPSACK
    // --------------------------------------------

    vector<int> knapsackSelection = knapsack(items, budget);

    // --------------------------------------------
    // STEP 4: BACKTRACKING
    // --------------------------------------------

    vector<int> current(items.size(), 0);

    SearchResult result;

    backtrack(
        items,
        0,
        budget,
        0,
        0,
        current,
        result
    );

    // --------------------------------------------
    // OUTPUT FOR NODE.JS
    // --------------------------------------------

    cout << "EVENTKIT_RESULT\n";

    long long totalCost = 0;
    int allocatedTypes = 0;
    int allocatedUnits = 0;

    for (int i = 0; i < static_cast<int>(items.size()); i++) {

        int quantity = result.quantities.empty()
            ? 0
            : result.quantities[i];

        long long cost =
            static_cast<long long>(quantity) *
            items[i].unitCost;

        totalCost += cost;

        if (quantity > 0) {
            allocatedTypes++;
            allocatedUnits += quantity;
        }

        cout
            << items[i].id << " "
            << quantity << " "
            << cost << " "
            << items[i].available << " "
            << knapsackSelection[i]
            << "\n";
    }

    cout
        << "SUMMARY "
        << totalCost << " "
        << allocatedTypes << " "
        << allocatedUnits
        << "\n";

    return 0;
}
