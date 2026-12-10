#include <iostream>
#include <vector>

int main() {
    int n = 5;
    std::vector<int> mahesh(n);

    for (int i = 0; i < mahesh.size(); i++) {
        mahesh[i] = i + 1;
        std::cout << mahesh[i] << " ";
    }

    return 0;
}
